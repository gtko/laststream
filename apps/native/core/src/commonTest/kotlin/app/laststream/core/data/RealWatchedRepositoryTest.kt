package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedEntry
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RealWatchedRepositoryTest {
    private val matrix = TitleSummary("603", MediaType.Movie, "Matrix")

    private suspend fun ready(server: FakeServer): RealWatchedRepository {
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        return RealWatchedRepository(graph.api) { "p1" }
    }

    @Test
    fun stubSansDonneesNiEcriture() = runTest {
        val repo = RealWatchedRepository()
        val title = TitleSummary("603", MediaType.Movie, "Matrix")
        repo.setWatched(MediaType.Movie, "603", watched = true)
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
        assertTrue(repo.watched().isEmpty())
        repo.setWatchLater(title, inList = true)
        repo.setInLibrary(title, inList = true)
        repo.setHidden(title, hidden = true)
        assertTrue(repo.watchLater().isEmpty() && repo.library().isEmpty() && repo.hidden().isEmpty())
    }

    @Test
    fun vusEtEpisodes() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Get, "/user/profiles/p1/watched") {
            Reply(200, """{"items":[{"type":"movie","tmdbId":603,"imdbId":null,"watched":1,"lastWatchedAt":"2026-01-02T10:00:00.000Z"},{"type":"series","tmdbId":1399,"imdbId":null,"watched":3,"lastWatchedAt":"2026-01-03T10:00:00.000Z"},{"type":"movie","tmdbId":null,"imdbId":"tt1","watched":1,"lastWatchedAt":"2026-01-04T10:00:00.000Z"}]}""")
        }
        server.on(HttpMethod.Get, "/user/profiles/p1/watched/movie/603") { Reply(200, """{"movie":true}""") }
        server.on(HttpMethod.Get, "/user/profiles/p1/watched/series/1399") {
            Reply(200, """{"episodes":[{"season":2,"episode":3,"finished":true,"positionSec":0,"durationSec":0}]}""")
        }
        server.on(HttpMethod.Put, "/user/profiles/p1/watched") { Reply(204) }
        val repo = ready(server)

        // Un titre sans identifiant TMDB est écarté ; les dates du serveur sont reprises telles quelles.
        assertEquals(
            listOf(
                WatchedEntry(MediaType.Movie, "603", "2026-01-02T10:00:00.000Z"),
                WatchedEntry(MediaType.Series, "1399", "2026-01-03T10:00:00.000Z"),
            ),
            repo.watched(),
        )
        assertTrue(repo.isWatched(MediaType.Movie, "603"))
        assertTrue(repo.isWatched(MediaType.Series, "1399", EpisodeRef(2, 3)))
        assertFalse(repo.isWatched(MediaType.Series, "1399", EpisodeRef(2, 4)))

        repo.setWatched(MediaType.Movie, "603", watched = true)
        assertEquals("""{"type":"movie","tmdbId":603,"watched":true}""", server.last(HttpMethod.Put, "/user/profiles/p1/watched").body)
        repo.setWatched(MediaType.Series, "1399", EpisodeRef(2, 3), watched = false)
        assertEquals(
            """{"type":"series","tmdbId":1399,"episodes":[{"season":2,"episode":3}],"watched":false}""",
            server.last(HttpMethod.Put, "/user/profiles/p1/watched").body,
        )
    }

    @Test
    fun serieVueSEcritEnUnPutAvecTousLesEpisodesSansJamaisEcrireLeTitre() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/watched") { Reply(204) }
        val repo = ready(server)

        repo.setEpisodesWatched(MediaType.Series, "1399", listOf(EpisodeRef(1, 1), EpisodeRef(1, 2), EpisodeRef(2, 1)), watched = true)
        assertEquals(1, server.count(HttpMethod.Put, "/user/profiles/p1/watched"))
        assertEquals(
            """{"type":"series","tmdbId":1399,"episodes":[{"season":1,"episode":1},{"season":1,"episode":2},{"season":2,"episode":1}],"watched":true}""",
            server.last(HttpMethod.Put, "/user/profiles/p1/watched").body,
        )
        // Une série sans épisode précisé est refusée côté client : aucune requête de plus, jamais d'écriture au niveau du titre.
        assertFailsWith<IllegalArgumentException> { repo.setWatched(MediaType.Series, "1399", null, watched = true) }
        repo.setEpisodesWatched(MediaType.Series, "1399", emptyList(), watched = true)
        assertEquals(1, server.count(HttpMethod.Put, "/user/profiles/p1/watched"))
        assertTrue(server.requests.filter { it.method == HttpMethod.Put }.all { "\"episodes\"" in it.body.orEmpty() })
    }

    @Test
    fun plusDeDeuxMilleEpisodesSeDecoupentEnTranches() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/watched") { Reply(204) }
        val repo = ready(server)

        repo.setEpisodesWatched(MediaType.Series, "1399", (1..4500).map { EpisodeRef(1, it) }, watched = false)
        assertEquals(3, server.count(HttpMethod.Put, "/user/profiles/p1/watched"))
    }

    @Test
    fun aVoirPlusTardEtMaListe() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Get, "/user/profiles/p1/watchlater") { Reply(200, """{"items":[{"type":"movie","tmdbId":603,"title":"Matrix"}]}""") }
        server.on(HttpMethod.Put, "/user/profiles/p1/watchlater/movie/603") { Reply(204) }
        server.on(HttpMethod.Delete, "/user/profiles/p1/watchlater/movie/603") { Reply(204) }
        server.on(HttpMethod.Get, "/user/profiles/p1/library") { Reply(200, """{"items":[{"type":"series","tmdbId":1399,"title":"Le Trône de fer"}]}""") }
        server.on(HttpMethod.Put, "/user/profiles/p1/library/series/1399") { Reply(204) }
        val repo = ready(server)

        assertEquals(listOf("603"), repo.watchLater().map { it.id })
        repo.setWatchLater(matrix, inList = true)
        assertEquals("""{"title":"Matrix"}""", server.last(HttpMethod.Put, "/user/profiles/p1/watchlater/movie/603").body)
        repo.setWatchLater(matrix, inList = false)
        assertEquals(1, server.count(HttpMethod.Delete, "/user/profiles/p1/watchlater/movie/603"))
        assertEquals(listOf(MediaType.Series), repo.library().map { it.type })
        repo.setInLibrary(TitleSummary("1399", MediaType.Series, "Le Trône de fer"), inList = true)
        assertEquals(1, server.count(HttpMethod.Put, "/user/profiles/p1/library/series/1399"))
    }

    @Test
    fun masquesEtReaffichage() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Get, "/user/profiles/p1/hidden.*") {
            Reply(200, """{"items":[{"key":"tv:1399","title":"Le Trône de fer","poster":"","addedAt":1}],"total":1,"nextCursor":null}""")
        }
        server.on(HttpMethod.Put, "/user/profiles/p1/hidden") { Reply(200, """{"total":1}""") }
        server.on(HttpMethod.Post, "/user/profiles/p1/hidden/remove") { Reply(200, """{"removed":1}""") }
        val repo = ready(server)

        assertEquals(listOf(TitleSummary("1399", MediaType.Series, "Le Trône de fer")), repo.hidden())
        repo.setHidden(matrix, hidden = true)
        assertEquals(
            """{"entries":[{"key":"movie:603","title":"Matrix","poster":""}]}""",
            server.last(HttpMethod.Put, "/user/profiles/p1/hidden").body,
        )
        repo.setHidden(matrix, hidden = false)
        assertEquals("""{"keys":["movie:603"]}""", server.last(HttpMethod.Post, "/user/profiles/p1/hidden/remove").body)
    }

    @Test
    fun refusDuServeurRemonteUneErreur() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/watched") { Reply(400, """{"error":"invalid_body"}""") }
        val repo = ready(server)
        assertFailsWith<ApiException> { repo.setWatched(MediaType.Movie, "603", watched = true) }
    }

    @Test
    fun sansProfilActifLecturesVidesEtEcrituresRefusees() = runTest {
        val repo = RealWatchedRepository(testGraph(FakeServer().also(Fixtures::account)).api) { null }
        assertTrue(repo.watched().isEmpty() && repo.hidden().isEmpty())
        assertFailsWith<ApiException> { repo.setHidden(matrix, hidden = true) }
    }
}
