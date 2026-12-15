package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.PlaybackRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertTrue

/** Concept 3 — ce que [PlaybackRepository] promet au lecteur, quelle que soit l'implémentation. */
abstract class PlaybackRepositoryContract {
    abstract suspend fun ready(): PlaybackRepository
    abstract val request: PlayRequest

    @Test
    fun segmentsValidesEtTries() = runTest {
        val segs = ready().skipInfo(request).segments
        assertTrue(segs.isNotEmpty())
        assertTrue(segs.all { it.endSec - it.startSec >= 3 && it.startSec >= 0 })
        assertTrue(segs.zipWithNext().all { (a, b) -> a.startSec <= b.startSec })
    }

    @Test
    fun sousTitresLangueDemandeeDabord() = runTest {
        val subs = ready().externalSubtitles(request, "fr")
        assertTrue(subs.isNotEmpty())
        assertTrue(subs.first().language == "fr")
        assertTrue(subs.all { it.url.isNotBlank() && it.id.isNotBlank() })
    }

    @Test
    fun texteDUnSousTitre() = runTest {
        val repo = ready()
        val text = repo.subtitleText(repo.externalSubtitles(request, "fr").first())
        assertTrue("-->" in text)
    }

    @Test
    fun envoiDUnRepere() = runTest {
        val ok = ready().submitSkip(request, SkipSegment(SkipKind.Intro, 10.0, 40.0), 1300.0)
        assertTrue(ok.isSuccess)
    }
}

private const val CFG = "/${Fixtures.CONFIG}"

class DemoPlaybackContractTest : PlaybackRepositoryContract() {
    override suspend fun ready() = DemoGraph().playback
    override val request = PlayRequest(TitleSummary("10378", MediaType.Movie, "Big Buck Bunny"))
}

class RealPlaybackContractTest : PlaybackRepositoryContract() {
    override suspend fun ready() = testGraph(
        FakeServer().also { s ->
            Fixtures.account(s)
            s.json(HttpMethod.Get, "$CFG/lt/tmdb/tv/1399/external_ids", """{"imdb_id":"tt0944947"}""")
            s.json(HttpMethod.Get, "$CFG/lt/skip/series/tt0944947/2/3", PlaybackFixtures.SKIP)
            s.on(HttpMethod.Post, "$CFG/lt/skip/submit") { Reply(200, """{"ok":true}""") }
            s.json(HttpMethod.Get, "/subtitles/series/tt0944947:2:3.json", PlaybackFixtures.SUBTITLES)
            s.on(HttpMethod.Get, "/sub/fr.srt") { Reply(200, PlaybackFixtures.SRT, mapOf("content-type" to "text/plain")) }
        },
    ).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }.playback

    override val request = PlayRequest(TitleSummary("1399", MediaType.Series, "Le Trône de fer"), 2, 3)
}

object PlaybackFixtures {
    const val SKIP = """{"segments":[
      {"kind":"credits","start":3000,"end":3120,"confidence":0.9},
      {"kind":"intro","start":60.5,"end":150,"inferred":true},
      {"kind":"recap","start":0,"end":1},
      {"kind":"bogus","start":1,"end":30}
    ],"analyzing":false}"""
    const val SUBTITLES = """{"subtitles":[
      {"id":"11","url":"https://subs.test/sub/en.srt","lang":"eng","release":"GoT.S02E03.720p"},
      {"id":"12","url":"https://subs.test/sub/fr.srt","lang":"fre","m":"h","release":"GoT.S02E03.1080p"},
      {"id":"13","url":"ftp://nope","lang":"fre"}
    ]}"""
    const val SRT = "1\n00:00:01,000 --> 00:00:03,000\nL'hiver vient.\n"
}
