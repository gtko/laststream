package app.laststream.player.mpv

import app.laststream.player.ARB_TRACK
import app.laststream.player.LANGS
import app.laststream.player.PROPS
import app.laststream.player.TrackKind
import io.kotest.property.Arb
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés du choix des pistes du lecteur Android. */
class TrackPickerPropertyTest {
    private val prefs = Arb.list(Arb.element(LANGS), 0..3)

    @Test
    fun pistesChoisiesDuBonType() = runTest {
        checkAll(PROPS, Arb.list(ARB_TRACK, 0..8), prefs, prefs) { tracks, a, s ->
            val c = TrackPicker.pick(tracks, a, s)
            val audio = tracks.filter { it.kind == TrackKind.Audio }
            assertEquals(audio.isEmpty(), c.audioId == null)
            c.audioId?.let { id -> assertTrue(audio.any { it.id == id }) }
            c.subtitleId?.let { id -> assertTrue(tracks.any { it.kind == TrackKind.Subtitle && it.id == id }) }
        }
    }

    @Test
    fun audioDansLaPremiereLanguePresente() = runTest {
        checkAll(PROPS, Arb.list(ARB_TRACK, 0..8), prefs) { tracks, a ->
            val audio = tracks.filter { it.kind == TrackKind.Audio }
            val chosen = TrackPicker.pickAudio(audio, a) ?: return@checkAll
            val first = a.mapNotNull(TrackPicker::normalize).firstOrNull { l -> audio.any { TrackPicker.normalize(it.language) == l } }
            if (first != null) assertEquals(first, TrackPicker.normalize(chosen.language))
        }
    }

    @Test
    fun normalisationIdempotente() = runTest {
        checkAll(PROPS, Arb.element(LANGS).orNull()) { code ->
            assertEquals(TrackPicker.normalize(code), TrackPicker.normalize(TrackPicker.normalize(code)))
        }
    }
}
