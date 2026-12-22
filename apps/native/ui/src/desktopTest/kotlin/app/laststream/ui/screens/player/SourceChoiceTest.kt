package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Caractéristiques, filtres et tri des sources (fonctions pures). */
class SourceChoiceTest {
    private fun src(id: String, label: String, size: Long? = null, score: Double = 0.0, lang: String? = null, quality: String? = null) =
        StreamSource(id, label, "https://x/$id", "Addon", quality, size, lang, score = score)

    @Test fun leDecodageMaterielEstPrioritaireSansRetirerDeSource() {
        val av1 = src("a", "Film.1080p.AV1", score = 1.0)
        val avc = src("b", "Film.720p.H264", score = 0.6)
        val uhd = src("c", "Film.2160p.HEVC", score = 2.0)
        val all = listOf(av1, avc, uhd)
        assertEquals(listOf(avc, av1, uhd), SourceChoice.rank(all, 1080, setOf("avc", "hevc")))
        assertEquals(listOf(av1, avc, uhd), SourceChoice.rank(all, 1080, emptySet()))
        assertEquals(listOf(uhd, av1, avc), SourceChoice.rank(all, 0, setOf("avc", "hevc", "av1")))
        assertEquals(listOf(avc, uhd, av1), SourceChoice.rank(all, 0, setOf("avc")))
    }

    @Test fun hdrCodecEtLangues() {
        val s = src("a", "Film.2025.MULTI.VFF.2160p.DV.HDR.x265")
        assertEquals("DV", SourceChoice.hdrTag(s))
        assertEquals("HEVC", SourceChoice.codecTag(s))
        assertEquals(listOf("MULTI", "FR"), SourceChoice.audioLangs(s))
        assertEquals("HDR10+", SourceChoice.hdrTag(src("b", "Film.HDR10+.1080p")))
        assertEquals("HDR", SourceChoice.hdrTag(src("b", "Film.HDR.1080p")))
        assertNull(SourceChoice.hdrTag(src("b", "Film.1080p")))
        assertEquals("AV1", SourceChoice.codecTag(src("c", "Film.AV1.1080p")))
        assertEquals("H.264", SourceChoice.codecTag(src("c", "Film.x264.1080p")))
        assertNull(SourceChoice.codecTag(src("c", "Film.1080p")))
        assertEquals(listOf("EN", "FR"), SourceChoice.audioLangs(src("d", "Film.VO.1080p", lang = "fr")).let { it.sorted() })
        assertEquals(emptyList(), SourceChoice.audioLangs(src("d", "Film.1080p")))
    }

    @Test fun debitDepuisTailleEtDuree() {
        assertEquals("2.7 Mb/s", SourceChoice.bitrateLabel(2_400_000_000, 7080.0))
        assertEquals("27 Mb/s", SourceChoice.bitrateLabel(24_000_000_000, 7080.0))
        assertNull(SourceChoice.bitrateLabel(null, 7080.0))
        assertNull(SourceChoice.bitrateLabel(100, 0.0))
        assertNull(SourceChoice.bitrateLabel(100, null))
    }

    @Test fun filtresEtTri() {
        val a = src("a", "F.1080p.VFF", size = 3_000_000_000, score = 0.9)
        val b = src("b", "F.2160p.VO", size = 14_000_000_000, score = 0.8)
        val c = src("c", "F.1080p.MULTI", size = 1_000_000_000, score = 0.5)
        val d = src("d", "F.720p", score = 0.1)
        val ranked = listOf(a, b, c, d)
        assertEquals(listOf(2160, 1080, 720), SourceChoice.heights(ranked))
        assertEquals(ranked, SourceChoice.view(ranked, null, null, SourceSort.Recommended))
        assertEquals(listOf(a, c), SourceChoice.view(ranked, 1080, null, SourceSort.Recommended))
        assertEquals(listOf(b), SourceChoice.view(ranked, null, "EN", SourceSort.Recommended))
        assertEquals(listOf(b, a, c, d), SourceChoice.view(ranked, null, null, SourceSort.Quality))
        assertEquals(listOf(b, a, c, d), SourceChoice.view(ranked, null, null, SourceSort.Size))
        assertEquals(emptyList(), SourceChoice.view(ranked, 720, "FR", SourceSort.Recommended))
    }

    @Test fun source4kLegerePasseDevantRemuxEtSurdimensionnee() {
        val remux = src("remux", "Film.2025.2160p.BluRay.REMUX.DV.HEVC", size = 62_000_000_000, score = 98.0)
        val oversized = src("big", "Film.2025.2160p.WEB-DL.HEVC", size = 28_000_000_000, score = 95.0)
        val light4k = src("light", "Film.2025.2160p.WEB-DL.HDR.HEVC", size = 12_000_000_000, score = 85.0)
        val fhd = src("fhd", "Film.2025.1080p.WEB-DL.H264", size = 4_000_000_000, score = 70.0)

        assertTrue(SourceChoice.isRemux(remux))
        assertFalse(SourceChoice.isRemux(light4k))
        assertTrue(SourceChoice.isHeavy(remux, durationSec = 7200.0))
        assertTrue(SourceChoice.isHeavy(oversized, durationSec = 7200.0))
        assertFalse(SourceChoice.isHeavy(light4k, durationSec = 7200.0))
        assertTrue(SourceChoice.isLightweight4k(light4k, durationSec = 7200.0))
        assertFalse(SourceChoice.isLightweight4k(remux, durationSec = 7200.0))
        assertFalse(SourceChoice.isLightweight4k(fhd, durationSec = 7200.0))

        val ranked = SourceChoice.rank(listOf(remux, oversized, fhd, light4k), durationSec = 7200.0)
        assertEquals(listOf(light4k, fhd, remux, oversized), ranked)
        assertEquals(light4k, SourceChoice.recommended(listOf(remux, oversized, fhd, light4k), durationSec = 7200.0))
        assertEquals(listOf("4K", "HDR", "HEVC", "13 Mb/s"), SourceChoice.tags(light4k, durationSec = 7200.0))
        assertEquals(listOf("4K", "DV", "HEVC", "REMUX"), SourceChoice.tags(remux))
    }

    @Test fun remuxSansDureeEstLourdMaisToujoursGardeEnRepli() {
        val remux = src("r", "Film.2160p.BDREMUX.HEVC", size = null, score = 99.0)
        assertTrue(SourceChoice.isRemux(remux))
        assertTrue(SourceChoice.isHeavy(remux))
        assertEquals(listOf(remux), SourceChoice.rank(listOf(remux)))
        assertEquals(remux, SourceChoice.recommended(listOf(remux)))
    }

    @Test fun laLangueEtLeDebitDuProfilPassentAvantLeScore() {
        val vo = src("vo", "Film.1080p.VO", size = 2_000_000_000, score = 0.9)
        val vf = src("vf", "Film.1080p.VFF", size = 2_000_000_000, score = 0.5)
        val unknown = src("x", "Film.1080p", size = 2_000_000_000, score = 0.7)
        val all = listOf(vo, unknown, vf)
        assertEquals(listOf(vo, unknown, vf), SourceChoice.rank(all))
        assertEquals(listOf(vf, unknown, vo), SourceChoice.rank(all, wish = SourceWish(language = "fr")))
        val big = src("big", "Film.1080p.VFF", size = 9_000_000_000, score = 1.0)
        val slow = SourceWish(maxKbps = SourceChoice.usableKbps("10"), assumedDurationSec = 5_400.0)
        assertEquals(vf, SourceChoice.rank(listOf(big, vf), wish = slow).first())
        assertEquals(8_000.0, SourceChoice.usableKbps("10"))
        assertNull(SourceChoice.usableKbps("auto"))
        assertEquals(720, SourceChoice.effectiveMaxHeight("720p", 1080))
        assertEquals(1080, SourceChoice.effectiveMaxHeight("auto", 1080))
        assertEquals(720, SourceChoice.effectiveMaxHeight("720p", 0))
    }
}
