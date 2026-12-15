package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.contract.PlaybackFixtures
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import app.laststream.core.model.TitleSummary
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class PlaybackRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"
    private val movie = PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix", imdbId = "tt0133093"))

    private suspend fun graph(server: FakeServer) = testGraph(server.also(Fixtures::account)).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    @Test
    fun segmentsDUnFilm() = runTest {
        val s = FakeServer()
        s.json(HttpMethod.Get, "$cfg/lt/skip/movie/tt0133093/0/0", PlaybackFixtures.SKIP)
        val info = graph(s).playback.skipInfo(movie)
        assertEquals(listOf(SkipKind.Intro, SkipKind.Credits), info.segments.map { it.kind })
        assertTrue(info.segments.first().inferred)
    }

    @Test
    fun panneDonneRien() = runTest {
        val s = FakeServer()
        s.json(HttpMethod.Get, "$cfg/lt/skip/movie/tt0133093/0/0", """{"error":"skip_unavailable"}""", status = 503)
        val repo = graph(s).playback
        assertTrue(repo.skipInfo(movie).segments.isEmpty())
        assertTrue(repo.externalSubtitles(movie, "fr").isEmpty())
        assertEquals("", repo.subtitleText(SubtitleFile("x", "https://subs.test/absent.srt", "fr", "Français")))
    }

    @Test
    fun sansImdbRien() = runTest {
        val repo = graph(FakeServer()).playback
        val noImdb = PlayRequest(TitleSummary("1", MediaType.Movie, "?"))
        assertTrue(repo.skipInfo(noImdb).segments.isEmpty())
        assertTrue(repo.submitSkip(noImdb, SkipSegment(SkipKind.Intro, 0.0, 30.0), 100.0).isFailure)
    }

    @Test
    fun envoiDUnRepereALastAddon() = runTest {
        val s = FakeServer()
        s.on(HttpMethod.Post, "$cfg/lt/skip/submit") { Reply(200, "") }
        val repo = graph(s).playback
        assertTrue(repo.submitSkip(movie, SkipSegment(SkipKind.Credits, 5000.04, 5100.0), 5200.0).isSuccess)
        val body = s.last(HttpMethod.Post, "$cfg/lt/skip/submit").body.orEmpty()
        assertTrue("\"kind\":\"credits\"" in body && "\"start\":5000.0" in body && "\"imdbId\":\"tt0133093\"" in body, body)
        // Trop court : refusé avant l'envoi.
        assertTrue(repo.submitSkip(movie, SkipSegment(SkipKind.Intro, 5.0, 6.0), 5200.0).isFailure)
    }

    @Test
    fun sousTitresDUnFilmAvecNomDeFichier() = runTest {
        val s = FakeServer()
        s.json(HttpMethod.Get, "/subtitles/movie/tt0133093/filename=Matrix.1999.mkv.json", PlaybackFixtures.SUBTITLES)
        val subs = graph(s).playback.externalSubtitles(movie, "en", "Matrix.1999.mkv")
        assertEquals(listOf("en", "fr"), subs.map { it.language })
        assertTrue(subs[1].hashMatch)
    }
}
