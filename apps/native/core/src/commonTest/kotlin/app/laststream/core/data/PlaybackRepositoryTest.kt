package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.contract.PlaybackFixtures
import app.laststream.core.model.FaceBox
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.model.WhoCastLine
import app.laststream.core.model.WhoLocalFace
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

    @Test
    fun whoAiPostEtGestionQuota() = runTest {
        val s = FakeServer()
        s.on(HttpMethod.Post, "$cfg/lt/who-ai") { Reply(200, PlaybackFixtures.WHO_AI) }
        val repo = graph(s).playback
        val req = WhoAiRequest(
            image = "data:image/jpeg;base64,/9j/4AAQ",
            tmdbId = "603",
            type = MediaType.Movie,
            time = 95.0,
            language = "fr-FR",
            title = "Matrix",
            cast = listOf(WhoCastLine(6384, "Keanu Reeves", "Neo")),
            local = listOf(WhoLocalFace(0.2f, 0.2f, 0.3f, 0.4f, "", 80)),
            face = FaceBox(0.2f, 0.2f, 0.3f, 0.4f),
        )
        val ok = repo.askWhoAi(req)
        assertTrue(ok.isSuccess)
        assertEquals("Kit Harington", ok.getOrThrow().actor?.name)
        val sent = s.last(HttpMethod.Post, "$cfg/lt/who-ai").body.orEmpty()
        assertTrue("\"tmdbId\":\"603\"" in sent && "\"type\":\"movie\"" in sent && "\"image\":\"data:image/jpeg;base64," in sent, sent)

        val quotaServer = FakeServer()
        quotaServer.on(HttpMethod.Post, "$cfg/lt/who-ai") { Reply(429, """{"error":"ai_quota_month"}""") }
        val err = graph(quotaServer).playback.askWhoAi(req).exceptionOrNull() as? ApiException
        assertEquals(429, err?.status)
        assertEquals("ai_quota_month", err?.code)
    }
}
