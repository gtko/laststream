package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Tests unitaires exhaustifs de l'extraction de badges, filtres et regroupements du panneau Sources. */
class SourceBadgesTest {
    private fun src(
        id: String,
        label: String,
        origin: String = "Torrentio",
        quality: String? = null,
        size: Long? = null,
        lang: String? = null,
        filename: String? = null,
        score: Double = 0.0,
    ) = StreamSource(id, label, "https://x/$id", origin, quality, size, lang, filename = filename, score = score)

    @Test
    fun parseExtraitQualiteVideoAudioLanguesOrigineEtReleaseGroup() {
        val s = src(
            id = "1",
            label = "Film.2025.2160p.BluRay.REMUX.DV.HDR10+.HEVC.10bit.TrueHD.Atmos.7.1.MULTI.VFF-GROUPX ⚡",
            origin = "Torrentio",
            size = 58_000_000_000L,
            filename = "Film.2025.2160p.BluRay.REMUX.DV.HDR10+.HEVC.10bit.TrueHD.Atmos.7.1.MULTI.VFF-GROUPX.mkv",
        )
        val meta = SourceBadges.parse(s, durationSec = 7200.0, french = true)
        assertEquals(QualityGroup.Uhd4k, meta.group)
        assertEquals("4K", meta.qualityLabel)
        assertEquals("58 Go", meta.sizeLabel)
        assertEquals("64 Mb/s", meta.bitrateLabel)
        assertEquals(listOf("REMUX", "Dolby Vision", "HDR10+", "HEVC · H.265", "10-bit"), meta.videoBadges.map { it.label })
        assertEquals(listOf("TrueHD", "Atmos", "7.1"), meta.audioBadges.map { it.label })
        assertEquals(listOf("VFF", "MULTI"), meta.langBadges)
        assertEquals("Torrentio", meta.origin)
        assertEquals("GROUPX", meta.releaseGroup)
        assertTrue(meta.isHdr)
        assertTrue(meta.isCached)
        assertTrue(meta.filename!!.contains("…"))
    }

    @Test
    fun parseCouvreTousLesFormatsSourceHdrCodecEtAudio() {
        val cases = listOf(
            src("a", "Show.1440p.WEB-DL.HDR10.AV1.DD+.5.1.VOSTFR-ABC.mkv") to Triple(QualityGroup.Qhd2k, listOf("WEB-DL", "HDR10", "AV1"), listOf("DD+", "5.1")),
            src("b", "Show.1080p.WEBRip.HLG.VP9.DTS-HD.MA.2.0.VF-DEF") to Triple(QualityGroup.Fhd1080, listOf("WEBRip", "HLG", "VP9"), listOf("DTS-HD MA", "2.0")),
            src("c", "Show.720p.HDTV.HDR.x264.DTS:X.VO") to Triple(QualityGroup.Hd720, listOf("HDTV", "HDR", "AVC · H.264"), listOf("DTS:X")),
            src("d", "Show.480p.DVD.DTS.EN") to Triple(QualityGroup.Sd, listOf("DVD"), listOf("DTS")),
            src("e", "Show.CAM.AC3.AAC") to Triple(QualityGroup.Other, listOf("CAM"), listOf("DD")),
            src("f", "Show.WEB.FLAC") to Triple(QualityGroup.Other, listOf("WEB"), listOf("FLAC")),
            src("g", "Show.BluRay.Opus") to Triple(QualityGroup.Other, listOf("BluRay"), listOf("Opus")),
            src("h", "Show.AAC") to Triple(QualityGroup.Other, emptyList(), listOf("AAC")),
            src("i", "Show.MP3") to Triple(QualityGroup.Other, emptyList(), listOf("MP3")),
        )
        for ((source, expected) in cases) {
            val meta = SourceBadges.parse(source, french = false)
            assertEquals(expected.first, meta.group, source.id)
            assertEquals(expected.second, meta.videoBadges.map { it.label }, source.id)
            assertEquals(expected.third, meta.audioBadges.map { it.label }, source.id)
        }
    }

    @Test
    fun headingsEtHelpersDeTroncatureEtReleaseGroup() {
        for (g in QualityGroup.entries) {
            assertTrue(g.heading(true).isNotBlank())
            assertTrue(g.heading(false).isNotBlank())
        }
        assertEquals("short.mkv", SourceBadges.truncateFilename("short.mkv"))
        assertNull(SourceBadges.extractReleaseGroup(null))
        assertNull(SourceBadges.extractReleaseGroup("Film.1080p.mkv"))
        assertNull(SourceBadges.extractReleaseGroup("Film-2025.mkv"))
        assertEquals("SPARKS", SourceBadges.extractReleaseGroup("Film.1080p-SPARKS.mkv"))
    }

    @Test
    fun filtresTriGroupesCompteursEtRaisonsDeRecommandation() {
        val s1 = src("1", "Film.2160p.WEB-DL.HDR.HEVC.VFF ⚡", origin = "Torrentio", size = 12_000_000_000L, score = 95.0)
        val s2 = src("2", "Film.1080p.BluRay.x264.VO", origin = "MediaFusion", size = 6_000_000_000L, score = 80.0)
        val s3 = src("3", "Film.1080p.WEB-DL.MULTI", origin = "Torrentio", size = 4_000_000_000L, score = 70.0)
        val all = listOf(s1, s2, s3)

        assertFalse(SourceFilterState().active)
        assertTrue(SourceFilterState(hdrOnly = true).active)
        assertEquals(mapOf(QualityGroup.Uhd4k to 1, QualityGroup.Fhd1080 to 2), SourceBadges.countByGroup(all))
        assertEquals(listOf("Torrentio" to 2, "MediaFusion" to 1), SourceBadges.countByOrigin(all))

        assertEquals(listOf(s1), SourceBadges.applyFilters(all, SourceFilterState(resolutions = setOf(QualityGroup.Uhd4k))))
        assertEquals(listOf(s1), SourceBadges.applyFilters(all, SourceFilterState(langs = setOf("VF"))))
        assertEquals(listOf(s2, s3), SourceBadges.applyFilters(all, SourceFilterState(langs = setOf("VO"))))
        assertEquals(listOf(s3), SourceBadges.applyFilters(all, SourceFilterState(langs = setOf("MULTI"))))
        assertEquals(listOf(s2), SourceBadges.applyFilters(all, SourceFilterState(origins = setOf("MediaFusion"))))
        assertEquals(listOf(s1), SourceBadges.applyFilters(all, SourceFilterState(cachedOnly = true)))
        assertEquals(listOf(s1), SourceBadges.applyFilters(all, SourceFilterState(hdrOnly = true)))

        assertEquals(listOf(s1, s2, s3), SourceBadges.applyFilters(all, SourceFilterState(sort = SourceSort.Quality)))
        assertEquals(listOf(s1, s2, s3), SourceBadges.applyFilters(all, SourceFilterState(sort = SourceSort.Size)))
        assertEquals(listOf(s1, s2, s3), SourceBadges.applyFilters(all, SourceFilterState(sort = SourceSort.Bitrate), durationSec = 7200.0))

        val groups = SourceBadges.groupByQuality(all)
        assertEquals(listOf(QualityGroup.Uhd4k, QualityGroup.Fhd1080), groups.map { it.first })
        assertEquals(2, groups[1].second.size)

        val reasonFr = SourceBadges.recommendationReason(s1, durationSec = 7200.0, french = true)
        assertTrue(reasonFr.contains("VF") && reasonFr.contains("4K fluide") && reasonFr.contains("cache"))
        val reasonEn = SourceBadges.recommendationReason(s3, durationSec = 7200.0, french = false)
        assertTrue(reasonEn.contains("multi-audio"))
    }
}
