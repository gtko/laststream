package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import io.ktor.http.decodeURLPart
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SourceRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"

    private suspend fun ready(server: FakeServer) = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    @Test
    fun sourcesDUnFilm() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/lt/tmdb/movie/603/external_ids", """{"id":603,"imdb_id":"tt0133093"}""")
        server.json(HttpMethod.Get, "$cfg/stream/movie/tt0133093.json", Fixtures.STREAMS)
        server.json(HttpMethod.Get, "/cfg/stream/movie/tt0133093.json", Fixtures.ADDON_STREAMS)
        val graph = ready(server)
        val list = graph.sources.streams(PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix")))

        // Triées par score ; le torrent sans lien est écarté (débridage « client » non repris).
        assertEquals(listOf("https://cdn.example/m.mkv", "https://app.test/play/abc", "https://addon.example/dl/1.mp4"), list.map { it.url })
        val uhd = list[0]
        assertEquals("2160p", uhd.quality)
        assertEquals(mapOf("Referer" to "https://example.org/", "User-Agent" to "Mozilla/5.0"), uhd.headers)
        assertTrue(uhd.notWebReady)
        val hd = list[1]
        assertEquals("Torrentio", hd.origin)
        assertEquals("1080p", hd.quality)
        assertEquals(4_500_000_000, hd.sizeBytes)
        assertEquals("multi", hd.language)
        assertEquals("Matrix.1999.MULTi.1080p.WEB-DL.mkv", hd.filename)
        assertEquals("Laststream 1080p\nMatrix 1999 MULTi 1080p WEB-DL\n💾 4.2 Go", hd.label)
        val dev = list[2]
        assertEquals("MonAddon", dev.origin)
        assertEquals("720p", dev.quality)
        assertEquals(1_400_000_000, dev.sizeBytes)
        // L'extension est interrogée directement par l'appareil, sans le jeton du compte.
        val direct = server.last(HttpMethod.Get, "/cfg/stream/movie/tt0133093.json")
        assertTrue(direct.url.startsWith("https://addon.example/"))
        assertNull(direct.headers["authorization"])
    }

    @Test
    fun sourcesDUnEpisode() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/lt/series/1399/episodes", Fixtures.EPISODES_1399)
        server.on(HttpMethod.Get, "$cfg/stream/series/.*") { Reply(200, """{"streams":[{"name":"A","url":"https://h/x.mkv","laststream":{"resolution":"1080p","score":1}}]}""") }
        val graph = ready(server)
        val got = TitleSummary("1399", MediaType.Series, "Le Trône de fer", imdbId = "tt0944947")
        val list = graph.sources.streams(PlayRequest(got, season = 2, episode = 3))
        assertEquals("https://h/x.mkv", list.single().url)
        val req = server.requests.last { it.path.startsWith("$cfg/stream/series/") }
        assertEquals("$cfg/stream/series/tt0944947:2:3.json", req.path.decodeURLPart())
    }

    @Test
    fun reponsePartielleRelue() = runTest {
        val server = FakeServer().also(Fixtures::account)
        var calls = 0
        server.on(HttpMethod.Get, "$cfg/stream/movie/tt1.json") {
            calls++
            if (calls == 1) Reply(200, """{"streams":[{"name":"A","url":"https://h/a.mkv","laststream":{"score":10}}],"pending":["Lent"]}""")
            else Reply(200, """{"streams":[{"name":"A","url":"https://h/a.mkv","laststream":{"score":10}},{"name":"B","url":"https://h/b.mkv","laststream":{"score":20}}],"pending":[]}""")
        }
        val graph = ready(server)
        val list = graph.sources.streams(PlayRequest(TitleSummary("1", MediaType.Movie, "X", imdbId = "tt1")))
        assertEquals(listOf("https://h/b.mkv", "https://h/a.mkv"), list.map { it.url })
        assertEquals(2, calls)
    }

    @Test
    fun pasEncoreSorti() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/stream/movie/tt2.json", """{"streams":[{"url":"https://h/c.mkv"}],"notYetDigital":true,"digitalDate":"2027-02-01"}""")
        val list = ready(server).sources.streams(PlayRequest(TitleSummary("2", MediaType.Movie, "X", imdbId = "tt2")))
        assertTrue(list.isEmpty())
    }

    @Test
    fun sansImdb() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/lt/tmdb/movie/3/external_ids", """{"id":3,"imdb_id":null}""")
        val err = assertFailsWith<ApiException> { ready(server).sources.streams(PlayRequest(TitleSummary("3", MediaType.Movie, "X"))) }
        assertEquals("no_imdb", err.code)
    }
}
