package app.laststream.player.mpv

import app.laststream.player.ARB_TRACK
import app.laststream.player.LANGS
import app.laststream.player.LoadOptions
import app.laststream.player.PROPS
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind
import io.kotest.property.Arb
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés du choix des pistes et des options mpv du bureau. */
class MpvPropertyTest {
    private val prefs = Arb.list(Arb.element(LANGS.filter { it.isNotEmpty() }), 0..3)

    @Test
    fun clesDeLangueIdempotentes() = runTest {
        checkAll(PROPS, Arb.element(LANGS).orNull()) { code ->
            assertEquals(Languages.key(code), Languages.key(Languages.key(code)))
            val expanded = Languages.expand(listOfNotNull(code))
            assertEquals(expanded.distinct(), expanded)
        }
    }

    @Test
    fun audioChoisiParmiLesPistesAudioDansLaLanguePreferee() = runTest {
        checkAll(PROPS, Arb.list(ARB_TRACK, 0..8), prefs) { tracks, langs ->
            val audio = tracks.filter { it.kind == TrackKind.Audio }
            val id = TrackSelection.chooseAudio(tracks, langs)
            assertEquals(audio.isEmpty(), id == null)
            if (id != null) assertTrue(audio.any { it.id == id })
            // La première langue préférée présente l'emporte.
            val first = langs.firstOrNull { l -> audio.any { Languages.same(it.language, l) } }
            if (first != null && id != null) assertTrue(audio.filter { it.id == id }.any { Languages.same(it.language, first) })
        }
    }

    @Test
    fun sousTitresChoisisParmiLesSousTitres() = runTest {
        checkAll(PROPS, Arb.list(ARB_TRACK, 0..8), prefs, prefs) { tracks, a, s ->
            val (audio, sub) = TrackSelection.choose(tracks, a, s)
            if (audio != null) assertTrue(tracks.any { it.kind == TrackKind.Audio && it.id == audio })
            if (sub != null) assertTrue(tracks.any { it.kind == TrackKind.Subtitle && it.id == sub })
            // Sans préférence de sous-titres, seulement une piste forcée.
            if (s.isEmpty() && sub != null) assertTrue(tracks.any { it.kind == TrackKind.Subtitle && it.id == sub && it.forced })
        }
    }

    @Test
    fun listeDePistesRelue() = runTest {
        checkAll(PROPS, Arb.list(ARB_TRACK, 0..6)) { tracks ->
            val json = JsonArray(
                tracks.map { t ->
                    JsonObject(
                        buildMap {
                            put("id", JsonPrimitive(t.id))
                            put("type", JsonPrimitive(when (t.kind) { TrackKind.Audio -> "audio"; TrackKind.Subtitle -> "sub"; TrackKind.Video -> "video" }))
                            t.title?.let { put("title", JsonPrimitive(it)) }
                            t.language?.let { put("lang", JsonPrimitive(it)) }
                            put("default", JsonPrimitive(t.default))
                            put("forced", JsonPrimitive(t.forced))
                        },
                    )
                },
            )
            assertEquals(tracks, TrackSelection.parseTrackList(json.toString()))
        }
    }

    @Test
    fun listeDePistesIllisibleDonneVide() = runTest {
        checkAll(PROPS, Arb.string(0..40)) { text ->
            // Jamais d'exception : au pire, aucune piste.
            TrackSelection.parseTrackList(text)
        }
    }

    @Test
    fun enTetesSansRetourALaLigneEtUnSeulUserAgent() = runTest {
        val names = Arb.element(listOf("User-Agent", "user-agent", "Referer", "Referrer", "Cookie", "X-Token", "Bad:Name", "Line\nBreak", " "))
        checkAll(PROPS, Arb.map(names, Arb.string(0..12), 0, 5)) { headers ->
            val steps = MpvOptions.headerSteps(headers)
            val sets = steps.filterIsInstance<MpvStep.Set>()
            assertEquals(1, sets.count { it.name == "user-agent" })
            assertEquals(1, sets.count { it.name == "referrer" })
            val values = sets.map { it.value } + steps.filterIsInstance<MpvStep.Command>().flatMap { it.args }
            assertTrue(values.none { '\r' in it || '\n' in it }, "$values")
        }
    }

    @Test
    fun chargementTermineParLoadfile() = runTest {
        checkAll(PROPS, Arb.numericDouble(0.0, 1e5), prefs, prefs, Arb.int(0..3)) { start, a, s, n ->
            val url = "https://cdn.test/$n.mkv"
            val steps = MpvOptions.loadSteps(url, LoadOptions(startSec = start, audioLanguages = a, subtitleLanguages = s))
            assertEquals(MpvStep.Command(listOf("loadfile", url, "replace")), steps.last())
            val startValue = steps.filterIsInstance<MpvStep.Set>().single { it.name == "start" }.value
            if (start > 0.0) assertEquals(start, startValue.toDouble(), 0.0005) else assertEquals("none", startValue)
        }
    }

    @Test
    fun pisteDesactiveeSeulementSansId() = runTest {
        checkAll(PROPS, Arb.element(TrackKind.entries), Arb.int(1..99).orNull()) { kind, id ->
            assertEquals(id == null, MpvOptions.trackProperty(kind, id).value == "no")
        }
    }

    @Test
    fun positionEtDureeJamaisNegatives() = runTest {
        checkAll(PROPS, Arb.numericDouble(-1e4, 1e6), Arb.numericDouble(-1e4, 1e6)) { pos, dur ->
            val r = StateReducer()
            val s = r.reduce(r.reduce(PlayerState(), "time-pos", pos), "duration", dur)
            assertTrue(s.positionSec >= 0 && s.durationSec >= 0, "$s")
        }
    }

    @Test
    fun tamponPairJamaisPlusGrandQueLaVideo() = runTest {
        checkAll(PROPS, Arb.int(1..4000), Arb.int(1..3000), Arb.int(1..4000), Arb.int(1..3000)) { vw, vh, ww, wh ->
            val r = VideoGeometry.renderSize(Size(vw, vh), Size(ww, wh))
            assertTrue(r.width % 2 == 0 && r.height % 2 == 0 && r.width >= 2 && r.height >= 2, "$r")
            assertTrue(r.width <= maxOf(2, vw + 1) && r.height <= maxOf(2, vh + 1), "$r pour ${vw}x$vh")
            assertTrue(VideoGeometry.stride(r.width) % 64 == 0 && VideoGeometry.stride(r.width) >= r.width * 4)
        }
    }
}
