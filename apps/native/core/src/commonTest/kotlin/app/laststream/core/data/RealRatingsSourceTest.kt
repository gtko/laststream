package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.model.MediaType
import app.laststream.core.repo.TitleRatings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RealRatingsSourceTest {
    private suspend fun source(server: FakeServer): RealRatingsSource {
        val graph = testGraph(server).also { it.auth.signIn("alice", "secret"); it.auth.selectProfile("p1") }
        return RealRatingsSource(graph.api)
    }

    @Test
    fun litLesNotesDisponibles() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/movie/tt0133093",
            """{"ratings":{"imdb":8.7,"rottentomatoes":83,"rottentomatoes_audience":null,"metacritic":73,"letterboxd":4.1,"tmdb":82,"trakt":null},"score":80}""",
        )
        assertEquals(TitleRatings(imdb = 8.7, rottenTomatoes = 83.0, metacritic = 73.0, letterboxd = 4.1, tmdb = 82.0), source(server).ratings(MediaType.Movie, "tt0133093"))
    }

    @Test
    fun indisponibleOuVideDonneNull() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/series/tt1", """{"ratings":{"imdb":null},"unavailable":true,"retryAfter":60}""")
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/series/tt2", """{"ratings":{"imdb":null,"metacritic":null},"score":null}""")
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/series/tt3", """{"score":null}""")
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/series/tt4", """[1]""")
        val s = source(server)
        assertNull(s.ratings(MediaType.Series, "tt1"))
        assertNull(s.ratings(MediaType.Series, "tt2"))
        assertNull(s.ratings(MediaType.Series, "tt3"))
        assertNull(s.ratings(MediaType.Series, "tt4"))
        assertTrue(TitleRatings().isEmpty)
    }
}
