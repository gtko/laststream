package app.laststream.player

import io.kotest.property.Arb
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PlayerFxTest {
    @Test
    fun modeNuit() {
        assertEquals("", PlayerFx.audioFilter(false))
        assertTrue(PlayerFx.audioFilter(true).startsWith("lavfi=[acompressor"))
    }

    @Test
    fun profilsDImage() {
        assertEquals("", PlayerFx.softwarePictureFilter(PictureMode.Off))
        assertTrue("cas" in PlayerFx.softwarePictureFilter(PictureMode.Film))
        assertTrue("deband" in PlayerFx.softwarePictureFilter(PictureMode.Anime))
        // Chaque profil GPU repose les mêmes propriétés : changer de profil n'en laisse aucune derrière lui.
        val keys = PictureMode.entries.map { m -> PlayerFx.gpuPictureProperties(m).map { it.first }.toSet() }
        assertEquals(1, keys.toSet().size)
        assertEquals("no", PlayerFx.gpuPictureProperties(PictureMode.Off).toMap()["deband"])
    }

    @Test
    fun secondesAuFormatDeMpv() {
        assertEquals("1.500", PlayerFx.seconds(1.5))
        assertEquals("-0.250", PlayerFx.seconds(-0.25))
        assertEquals("0.000", PlayerFx.subtitleDelay(Double.NaN))
        assertEquals("600.000", PlayerFx.subtitleDelay(9999.0))
        assertEquals("1.000", PlayerFx.subtitleSpeed(0.0))
        assertEquals("2.000", PlayerFx.subtitleSpeed(10.0))
    }

    @Test
    fun plageDExtrait() {
        assertEquals(85.0 to 100.0, PlayerFx.clipRange(100.0, 3600.0))
        assertEquals(0.0 to 10.0, PlayerFx.clipRange(10.0, 3600.0))
        assertEquals(3585.0 to 3600.0, PlayerFx.clipRange(4000.0, 3600.0))
        assertNull(PlayerFx.clipRange(0.2, 3600.0))
        assertNull(PlayerFx.clipRange(Double.NaN, 3600.0))
        assertEquals(listOf("dump-cache", "85.000", "100.000", "/tmp/a.mkv"), PlayerFx.clipCommand(85.0, 100.0, "/tmp/a.mkv"))
    }

    @Test
    fun nomDExtrait() {
        assertEquals("laststream-le-tr-ne-de-fer-s1-123s.mkv", PlayerFx.clipFileName("Le Trône de fer S1", 123.4))
        assertEquals("laststream-extrait-0s.mkv", PlayerFx.clipFileName("¿?", -5.0))
    }

    @Test
    fun proprietesPlageEtNom() = runTest {
        checkAll(PROPS, Arb.double(-1e5, 1e5), Arb.double(0.0, 1e5)) { pos, dur ->
            val r = PlayerFx.clipRange(pos, dur)
            if (r != null) {
                assertTrue(r.first >= 0 && r.second - r.first in 1.0..PlayerFx.CLIP_SECONDS + 1e-9)
                if (dur > 0) assertTrue(r.second <= dur)
            }
        }
        checkAll(PROPS, Arb.string(0..80), Arb.double(-1e6, 1e6)) { name, at ->
            val f = PlayerFx.clipFileName(name, at)
            assertTrue(f.startsWith("laststream-") && f.endsWith("s.mkv") && f.all { it.isLetterOrDigit() || it in "-." }, f)
        }
    }

    @Test
    fun proprietesDesReglages() = runTest {
        checkAll(PROPS, Arb.double(-1e4, 1e4)) { v ->
            val all = listOf(Tuning.SubtitleDelay(v), Tuning.SubtitleSpeed(v), Tuning.SubtitleVisible(v > 0), Tuning.NightAudio(v > 0)) +
                PictureMode.entries.map { Tuning.Picture(it) }
            for (t in all) for (gpu in listOf(true, false)) {
                val props = PlayerFx.properties(t, gpu)
                assertTrue(props.isNotEmpty() && props.all { (k, _) -> k.isNotBlank() }, "$t")
            }
        }
        assertEquals(listOf("vf" to ""), PlayerFx.properties(Tuning.Picture(PictureMode.Off), gpu = false))
        assertEquals(listOf("sub-visibility" to "no"), PlayerFx.properties(Tuning.SubtitleVisible(false), gpu = true))
    }

    @Test
    fun reglagesImageManuelsEtPrereglages() {
        val standard = PlayerFx.presetSettings(PicturePreset.Standard)
        assertEquals(PictureSettings(), standard)
        for (preset in PicturePreset.entries) {
            val s = PlayerFx.presetSettings(preset)
            assertEquals(preset, s.preset)
            val props = PlayerFx.properties(Tuning.PictureAdjust(s), gpu = false).toMap()
            assertEquals(
                setOf("brightness", "contrast", "saturation", "gamma", "video-zoom", "video-aspect-override"),
                props.keys,
            )
        }
        val clamped = PlayerFx.pictureProperties(
            PictureSettings(
                brightness = 250,
                contrast = -250,
                saturation = 150,
                gamma = -150,
                zoom = 5.0,
                aspectOverride = AspectOverride.Ratio21x9,
            ),
        ).toMap()
        assertEquals("100", clamped["brightness"])
        assertEquals("-100", clamped["contrast"])
        assertEquals("100", clamped["saturation"])
        assertEquals("-100", clamped["gamma"])
        assertEquals("1.000", clamped["video-zoom"])
        assertEquals("21:9", clamped["video-aspect-override"])

        val nanZoom = PlayerFx.pictureProperties(PictureSettings(zoom = Double.NaN, aspectOverride = AspectOverride.Stretch)).toMap()
        assertEquals("0.000", nanZoom["video-zoom"])
        assertEquals("0", nanZoom["video-aspect-override"])
    }
}
