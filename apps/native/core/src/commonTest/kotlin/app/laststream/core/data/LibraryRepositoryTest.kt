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
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LibraryRepositoryTest {
    private val got = TitleSummary("1399", MediaType.Series, "Le Trône de fer", posterUrl = "https://image.tmdb.org/t/p/w342/got.jpg")
    private val matrix = TitleSummary("603", MediaType.Movie, "Matrix", posterUrl = "https://image.tmdb.org/t/p/w500/p.jpg", imdbId = "tt0133093")

    private suspend fun ready(server: FakeServer) = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    @Test
    fun maListe() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/library/.*") { Reply(204) }
        server.on(HttpMethod.Delete, "/user/profiles/p1/library/.*") { Reply(204) }
        val graph = ready(server)
        // L'élément sans identifiant TMDB est écarté ; l'affiche passe en w500.
        assertEquals("https://image.tmdb.org/t/p/w500/matrix.jpg", graph.library.myList.value.single().posterUrl)

        graph.library.setInMyList(got, true)
        assertEquals(listOf("1399", "603"), graph.library.myList.value.map { it.id })
        val put = server.last(HttpMethod.Put, "/user/profiles/p1/library/series/1399")
        assertEquals("""{"title":"Le Trône de fer","poster":"https://image.tmdb.org/t/p/w500/got.jpg"}""", put.body)
        assertEquals("Bearer tok-1", put.headers["authorization"])

        graph.library.setInMyList(matrix, false)
        assertEquals(1, server.count(HttpMethod.Delete, "/user/profiles/p1/library/movie/603"))
        assertEquals(listOf("1399"), graph.library.myList.value.map { it.id })
    }

    @Test
    fun maListeAnnuleeSiRefus() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/library/.*") { Reply(400, """{"error":"invalid_body"}""") }
        val graph = ready(server)
        assertFailsWith<ApiException> { graph.library.setInMyList(got, true) }
        assertEquals(listOf("603"), graph.library.myList.value.map { it.id })
    }

    @Test
    fun progressionSynchronisee() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/progress") { Reply(200, """{"item":{}}""") }
        val graph = ready(server)
        graph.library.saveProgress(PlayRequest(got, season = 2, episode = 3), 600.7, 3000.2)
        val put = server.last(HttpMethod.Put, "/user/profiles/p1/progress")
        assertEquals("""{"type":"series","tmdbId":1399,"season":2,"episode":3,"positionSec":600,"durationSec":3000}""", put.body)
        val resume = graph.library.continueWatching.value.single()
        assertEquals(2, resume.resumeSeason)
        assertEquals(0.2f, resume.progress!!, 0.01f)

        // Film presque fini : sort de « Reprendre ».
        graph.library.saveProgress(PlayRequest(matrix), 5900.0, 6000.0)
        assertEquals("""{"type":"movie","tmdbId":603,"positionSec":5900,"durationSec":6000}""", server.last(HttpMethod.Put, "/user/profiles/p1/progress").body)
        assertEquals(listOf("1399"), graph.library.continueWatching.value.map { it.id })
    }

    @Test
    fun progressionRenvoyeeApresCoupure() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/progress") { Reply(503, """{"error":"unavailable"}""") }
        val graph = ready(server)
        graph.library.saveProgress(PlayRequest(matrix), 120.0, 6000.0) // ne lève pas
        server.on(HttpMethod.Put, "/user/profiles/p1/progress") { Reply(200, "{}") }
        graph.library.refresh()
        assertEquals(2, server.count(HttpMethod.Put, "/user/profiles/p1/progress"))
        assertEquals("""{"type":"movie","tmdbId":603,"positionSec":120,"durationSec":6000}""", server.last(HttpMethod.Put, "/user/profiles/p1/progress").body)
    }

    @Test
    fun repriseEtRetrait() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "/user/profiles/p1/continue", Fixtures.CONTINUE)
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/tmdb/tv/1399", Fixtures.TV_1399)
        server.json(HttpMethod.Get, "/user/profiles/p1/progress/series/1399", """{"items":[
            {"season":2,"episode":3,"positionSec":600,"durationSec":3000,"finished":false},
            {"season":2,"episode":2,"positionSec":2990,"durationSec":3000,"finished":true}]}""")
        server.on(HttpMethod.Delete, "/user/profiles/p1/continue/series/1399") { Reply(204) }
        val graph = ready(server)
        val item = graph.library.continueWatching.value.single()
        assertEquals("https://image.tmdb.org/t/p/w500/got.jpg", item.posterUrl)
        assertEquals(600.0, item.resumePositionSec)
        assertEquals(600.0, graph.library.resumePosition(MediaType.Series, "1399", 2, 3))
        assertNull(graph.library.resumePosition(MediaType.Series, "1399", 2, 2))
        assertNull(graph.library.resumePosition(MediaType.Series, "1399", 1, 1))

        graph.library.removeFromContinue(item)
        assertTrue(graph.library.continueWatching.value.isEmpty())
        assertEquals(1, server.count(HttpMethod.Delete, "/user/profiles/p1/continue/series/1399"))
    }
}
