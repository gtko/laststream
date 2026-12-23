package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationEntry
import app.laststream.core.model.MigrationIssue
import app.laststream.core.model.MigrationProblem
import app.laststream.core.model.MigrationRef
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.StremioException
import app.laststream.core.model.StremioFailure
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class RealMigrationRepositoryTest {
    private val lt = "/${Fixtures.CONFIG}/lt"
    private val all = MigrationCategory.entries.toSet()

    private suspend fun ready(server: FakeServer) = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    private fun server() = FakeServer().also {
        Fixtures.account(it)
        it.on(HttpMethod.Put, "/user/profiles/p1/.*") { Reply(204) }
    }

    @Test
    fun leCompteEstLuChezStremioSeulementEtLaSessionFermee() = runTest {
        val server = server()
        server.json(HttpMethod.Post, "/api/login", """{"result":{"authKey":"cle"}}""")
        server.json(HttpMethod.Post, "/api/datastoreGet", """{"result":[{"_id":"tt1","name":"Film","type":"movie","state":{}}]}""")
        val b = ready(server).migration.readStremio(" a@b.fr ", "motdepasse")
        assertEquals(2, b.entries.size)
        assertEquals(1, server.count(HttpMethod.Post, "/api/logout"))
        val withSecret = server.requests.filter { "motdepasse" in it.body.orEmpty() || "cle" in it.body.orEmpty() }
        assertTrue(withSecret.isNotEmpty() && withSecret.all { it.url.startsWith("https://api.strem.io/") })
        assertTrue(withSecret.none { "authorization" in it.headers }, "le jeton Laststream ne part pas chez Stremio")
        assertTrue("\"email\":\"a@b.fr\"" in server.last(HttpMethod.Post, "/api/login").body.orEmpty())
    }

    @Test
    fun lesEchecsStremioSontDistingues() = runTest {
        suspend fun failure(status: Int, body: String): StremioFailure {
            val server = server()
            server.json(HttpMethod.Post, "/api/login", body, status)
            return assertFailsWith<StremioException> { ready(server).migration.readStremio("a", "b") }.failure
        }
        assertEquals(StremioFailure.Credentials, failure(200, """{"error":{"wrongPass":true}}"""))
        assertEquals(StremioFailure.Credentials, failure(200, """{"error":{"code":2}}"""))
        assertEquals(StremioFailure.Credentials, failure(401, "{}"))
        assertEquals(StremioFailure.Other, failure(200, """{"error":{"message":"non"}}"""))
        assertEquals(StremioFailure.Other, failure(200, """{"result":{}}"""))
        assertEquals(StremioFailure.Other, failure(200, """{}"""))
        assertEquals(StremioFailure.Other, failure(500, "{}"))
    }

    private fun entry(title: String, ref: MigrationRef, type: MediaType, category: MigrationCategory) = MigrationEntry(title, ref, type, category)

    @Test
    fun ecritSurLeProfilEtDitCeQuiNAPasPuEtreRepris() = runTest {
        val server = server()
        server.on(HttpMethod.Get, "$lt/tmdb/find/tt4") { r ->
            Reply(200, if (r.query["external_source"] == "imdb_id") """{"tv_results":[{"id":40,"name":"Série","poster_path":"/s.jpg"}]}""" else "{}")
        }
        server.on(HttpMethod.Get, "$lt/tmdb/find/77") { Reply(200, """{"movie_results":[{"id":70,"title":"Par TVDB"}]}""") }
        server.json(HttpMethod.Get, "$lt/tmdb/find/tt9", """{"movie_results":[],"tv_results":[]}""")
        server.json(HttpMethod.Get, "/meta/series/tt4.json", """{"meta":{"videos":[{"id":"tt4:0:1","season":0,"episode":1},{"id":"tt4:1:1","season":1,"number":1},{"id":"tt4:1:2","season":1,"episode":2}]}}""")
        server.on(HttpMethod.Put, "/user/profiles/p1/library/movie/70") { Reply(403, """{"error":"forbidden"}""") }
        val serie = entry("Série", MigrationRef(imdb = "tt4"), MediaType.Series, MigrationCategory.Library)
        val bundle = MigrationBundle(
            MigrationSource.Stremio,
            listOf(
                serie.copy(category = MigrationCategory.Progress, episodes = listOf(EpisodeRef(1, 2)), positionSec = 60, durationSec = 600),
                serie.copy(category = MigrationCategory.Watched, stremioWatched = "tt4:1:2:3:eJxjAwAABwAH"),
                serie.copy(title = "Rien vu", category = MigrationCategory.Watched),
                serie.copy(title = "Champ abîmé", category = MigrationCategory.Watched, stremioWatched = "tt4:1:2:3:###"),
                serie.copy(category = MigrationCategory.Watchlist),
                serie,
                entry("Par TVDB", MigrationRef(tvdb = 77), MediaType.Movie, MigrationCategory.Library),
                entry("Inconnu", MigrationRef(imdb = "tt9"), MediaType.Movie, MigrationCategory.Library),
                entry("Chaîne", MigrationRef(), MediaType.Movie, MigrationCategory.Library).copy(skip = MigrationProblem.UnsupportedType),
            ),
        )
        val report = ready(server).migration.write(bundle, all)
        assertEquals(mapOf(MigrationCategory.Library to 1, MigrationCategory.Watchlist to 1, MigrationCategory.Watched to 1, MigrationCategory.Progress to 1), report.imported)
        assertEquals(listOf(MigrationIssue("Chaîne", MigrationProblem.UnsupportedType), MigrationIssue("Rien vu", MigrationProblem.NoWatchedEpisode)), report.skipped)
        assertEquals(
            setOf(MigrationIssue("Par TVDB", MigrationProblem.Refused), MigrationIssue("Inconnu", MigrationProblem.NotOnTmdb), MigrationIssue("Champ abîmé", MigrationProblem.UnreadableEpisodes)),
            report.failed.toSet(),
        )
        assertEquals("""{"type":"series","tmdbId":40,"episodes":[{"season":1,"episode":1},{"season":1,"episode":2}],"watched":true}""", server.last(HttpMethod.Put, "/user/profiles/p1/watched").body)
        assertEquals("""{"type":"series","tmdbId":40,"season":1,"episode":2,"positionSec":60,"durationSec":600,"imported":true}""", server.last(HttpMethod.Put, "/user/profiles/p1/progress").body)
        assertEquals(1, server.count(HttpMethod.Get, "$lt/tmdb/find/tt4"), "un titre présent plusieurs fois n'est cherché qu'une fois")
    }

    @Test
    fun uneCoupureArreteLImportSansPerdreLeReste() = runTest {
        val server = server()
        server.on(HttpMethod.Put, "/user/profiles/p1/library/.*") { Reply(503, """{"error":"down"}""") }
        val bundle = MigrationBundle(MigrationSource.Simkl, listOf(1L, 2L, 3L).map { entry("F$it", MigrationRef(tmdb = it), MediaType.Movie, MigrationCategory.Library) })
        val report = ready(server).migration.write(bundle, all)
        assertEquals(3, report.remaining)
        assertEquals(0, report.total)
        assertTrue(report.failed.isEmpty())
    }

    @Test
    fun sansProfilRienNEstEcrit() = runTest {
        val e = assertFailsWith<ApiException> { testGraph(server()).migration.write(MigrationBundle(MigrationSource.Nuvio, emptyList()), all) }
        assertEquals(ApiException.NO_PROFILE, e.code)
    }
}
