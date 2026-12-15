package app.laststream.core.props

import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import app.laststream.core.sources.PlaybackMapper
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés de la lecture des segments de saut et des sous-titres externes. */
class PlaybackMapperPropertyTest {
    private val kinds = listOf("intro", "recap", "credits", "postcredits", "preview", "bogus", "")

    private val rawSegment = arbitrary {
        buildJsonObject {
            put("kind", Arb.element(kinds).bind())
            put("start", Arb.double(-50.0, 5000.0).bind())
            put("end", Arb.double(-50.0, 5000.0).bind())
            if (Arb.boolean().bind()) put("inferred", true)
        }
    }

    @Test
    fun segmentsToujoursValidesEtTries() = runTest {
        checkAll(PROPS, Arb.list(rawSegment, 0..10)) { list ->
            val info = PlaybackMapper.parseSkip(buildJsonObject { put("segments", JsonArray(list)) })
            assertTrue(info.segments.all { it.startSec >= 0 && it.endSec - it.startSec >= PlaybackMapper.MIN_SEGMENT })
            assertTrue(info.segments.zipWithNext().all { (a, b) -> a.startSec <= b.startSec })
            assertTrue(info.segments.size <= list.size)
        }
    }

    @Test
    fun envoiBorneALaDuree() = runTest {
        checkAll(PROPS, Arb.element(SkipKind.entries), Arb.double(-100.0, 4000.0), Arb.double(-100.0, 4000.0), Arb.double(0.0, 4000.0)) { kind, a, b, d ->
            val body = PlaybackMapper.skipSubmission("series", "tt1", 1, 2, SkipSegment(kind, a, b), d)
            if (body != null) {
                val start = body["start"].toString().toDouble()
                val end = body["end"].toString().toDouble()
                assertTrue(start >= 0 && end <= d + 0.05 && end - start >= PlaybackMapper.MIN_SEGMENT)
                assertTrue(kind in setOf(SkipKind.Intro, SkipKind.Recap, SkipKind.Credits))
            }
        }
    }

    private val sub = arbitrary {
        val n = Arb.int(0..30).bind()
        SubtitleFile("s$n", "https://subs.test/$n.srt", Arb.element(listOf("fr", "en", "de", "")).bind(), "x", Arb.string(0..20).bind(), Arb.boolean().bind())
    }

    @Test
    fun fusionSansDoublonLanguePrefereeDabord() = runTest {
        checkAll(PROPS, Arb.list(Arb.list(sub, 0..8), 0..3), Arb.element(listOf("fr", "fre", "en", "de"))) { lists, pref ->
            val merged = PlaybackMapper.mergeSubtitles(lists, pref, perLang = 3)
            assertEquals(merged.size, merged.map { it.url }.toSet().size)
            assertTrue(merged.groupBy { it.language }.values.all { it.size <= 3 })
            val p = PlaybackMapper.language(pref)
            val firstOther = merged.indexOfFirst { it.language != p }
            if (firstOther >= 0) assertTrue(merged.drop(firstOther).none { it.language == p })
        }
    }

    @Test
    fun langueEtEncodage() = runTest {
        checkAll(PROPS, Arb.string(0..30).orNull()) { code ->
            val l = PlaybackMapper.language(code)
            assertEquals(l, PlaybackMapper.language(l))
        }
        checkAll(PROPS, Arb.string(0..40)) { text ->
            val e = PlaybackMapper.encode(text)
            assertTrue(e.all { it.isLetterOrDigit() || it in "-._~:%" })
            assertTrue(PlaybackMapper.releaseSimilarity(text, text) in listOf(0.0, 1.0))
        }
    }

    @Test
    fun exemples() {
        assertEquals("fr", PlaybackMapper.language("fre"))
        assertEquals("pt", PlaybackMapper.language("pt-BR"))
        assertEquals("", PlaybackMapper.language("und"))
        assertEquals("tt1%3Fx%20y:1", PlaybackMapper.encode("tt1?x y:1"))
        assertEquals("https://opensubtitles-v3.strem.io/subtitles/movie/tt1.json", PlaybackMapper.openSubtitlesUrl("movie", "tt1"))
        assertEquals("postcredits", PlaybackMapper.kindName(SkipKind.PostCredits))
        assertTrue(PlaybackMapper.releaseSimilarity("Show.S01E01.1080p.WEB", "show s01e01 720p web") > 0.5)
    }
}
