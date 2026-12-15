package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RealSkipRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"

    private suspend fun repo(server: FakeServer): RealSkipRepository {
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        return RealSkipRepository(graph.api)
    }

    @Test
    fun sansClientAucunSegment() = runTest {
        assertTrue(RealSkipRepository().segments(MediaType.Series, "tt0944947", EpisodeRef(1, 1)).isEmpty())
    }

    @Test
    fun segmentsDUnEpisodeTriesEtFiltres() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get, "$cfg/lt/skip/series/tt0944947/2/5",
            """{"segments":[
              {"kind":"credits","start":2500.5,"end":2600,"confidence":0.8},
              {"kind":"intro","start":10,"end":70},
              {"kind":"recap","start":0,"end":2},
              {"kind":"preview","start":5,"end":40,"confidence":0.3},
              {"kind":"credits","start":2400,"end":2500,"inferred":true},
              {"kind":"credits","start":2400,"end":2500,"confidence":0.5},
              {"kind":"postcredits","start":2600,"end":2700},
              {"kind":"intro","start":-5,"end":60},
              {"kind":"recap","start":"x","end":60},
              {"start":1,"end":50},
              "bruit"
            ],"analyzing":false}""",
        )
        val list = repo(server).segments(MediaType.Series, "tt0944947", EpisodeRef(2, 5))
        assertEquals(listOf(SkipSegment(SkipKind.Intro, 10.0, 70.0), SkipSegment(SkipKind.Credits, 2500.5, 2600.0)), list)
    }

    @Test
    fun filmSaisonZeroEtErreursTolerees() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/lt/skip/movie/tt0133093/0/0", """{"segments":[{"kind":"intro","start":1,"end":9}]}""")
        val repo = repo(server)
        assertEquals(listOf(SkipSegment(SkipKind.Intro, 1.0, 9.0)), repo.segments(MediaType.Movie, "tt0133093"))
        // Route inconnue (404) ou corps sans liste : liste vide.
        assertTrue(repo.segments(MediaType.Movie, "tt404").isEmpty())
        server.json(HttpMethod.Get, "$cfg/lt/skip/movie/tt1/0/0", """{"error":"x"}""")
        assertTrue(repo.segments(MediaType.Movie, "tt1").isEmpty())
        server.json(HttpMethod.Get, "$cfg/lt/skip/movie/tt2/0/0", """[1,2]""")
        assertTrue(repo.segments(MediaType.Movie, "tt2").isEmpty())
    }

    @Test
    fun identifiantImdbInvalideNeFaitAucuneRequete() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val repo = repo(server)
        assertTrue(repo.segments(MediaType.Movie, "../admin").isEmpty())
        assertTrue(repo.segments(MediaType.Movie, "603").isEmpty())
        assertTrue(server.requests.none { "skip" in it.path })
    }
}
