package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.set
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Cartes, filtres et tri du sélecteur de sources du lecteur (sources/picker.ts du web). */
class SourceFactsTest {
    init { app.laststream.core.i18n.Strings.current = app.laststream.core.i18n.Strings.forLanguage("fr") }

    private val remux = StreamSource(
        "r", "Laststream ⚡\nFilm.2019.2160p.BluRay.REMUX.HEVC.DV.HDR10.TrueHD.Atmos.7.1-FGT", "u", "Torrentio",
        sizeBytes = 70_000_000_000, filename = "Film.2019.2160p.BluRay.REMUX.HEVC.DV.HDR10.TrueHD.Atmos.7.1.MULTI-FGT.mkv",
    )
    private val web = StreamSource("w", "Film 1080p WEB-DL x264 VFF AAC 2.0", "u", "Comet", language = "fr", cached = false, bitrateKbps = 6_000)

    @Test fun detailsLusDansLeNom() {
        assertEquals(SourceGroup.Uhd, SourceFacts.group(remux))
        assertEquals("REMUX", SourceFacts.sourceType(remux))
        assertEquals("HEVC", SourceFacts.codec(remux))
        assertEquals(listOf("DV", "HDR10"), SourceFacts.hdr(remux))
        assertEquals("TrueHD Atmos 7.1", SourceFacts.audio(remux))
        assertEquals(listOf("MULTI"), SourceFacts.langs(remux))
        assertTrue(SourceFacts.cached(remux))
        assertEquals("WEB-DL", SourceFacts.sourceType(web))
        assertEquals("AVC", SourceFacts.codec(web))
        assertEquals(listOf("VF"), SourceFacts.langs(web))
        assertFalse(SourceFacts.cached(web))
        assertEquals("AAC 2.0", SourceFacts.audio(web))
        assertEquals("≈ 6 Mb/s", SourceFacts.bitrateLabel(web, 120))
        assertEquals(listOf("HDR10+"), SourceFacts.hdr(StreamSource("h", "Film HDR10+ HDR", "u", "o")))
        assertEquals(listOf("HDR"), SourceFacts.hdr(StreamSource("h", "Film HDR", "u", "o")))
        assertEquals(listOf("VFF"), SourceFacts.langs(StreamSource("v", "Film TRUEFRENCH VF", "u", "o")))
        assertEquals(SourceGroup.Other, SourceFacts.group(StreamSource("x", "Film", "u", "o")))
    }

    @Test fun filtresTriGroupesOrigines() {
        val list = listOf(remux, web)
        assertEquals(listOf(web), SourceFacts.applyFilters(list, SourceFilters(groups = setOf(SourceGroup.Fhd))))
        assertEquals(listOf(remux), SourceFacts.applyFilters(list, SourceFilters(cachedOnly = true)))
        assertEquals(listOf(remux), SourceFacts.applyFilters(list, SourceFilters(hdrOnly = true)))
        assertEquals(listOf(remux), SourceFacts.applyFilters(list, SourceFilters(langs = setOf(LangFilter.Multi))))
        assertEquals(listOf(web), SourceFacts.applyFilters(list, SourceFilters(origins = setOf("Comet"))))
        assertTrue(SourceFilters(hdrOnly = true).active)
        assertFalse(SourceFilters().active)
        assertEquals(listOf(remux, web), SourceFacts.sort(listOf(web, remux), SourceSort.Size, 120))
        assertEquals(listOf(remux, web), SourceFacts.sort(listOf(web, remux), SourceSort.Quality, 120))
        assertEquals(listOf(remux, web), SourceFacts.sort(listOf(web, remux), SourceSort.Bitrate, 120))
        assertEquals(listOf(web, remux), SourceFacts.sort(listOf(web, remux), SourceSort.Recommended, 120))
        assertEquals(listOf(SourceGroup.Uhd, SourceGroup.Fhd), SourceFacts.groups(listOf(web, remux)).map { it.first })
        assertEquals(listOf("Comet" to 1, "Torrentio" to 1), SourceFacts.origins(list))
        assertTrue(SourceFacts.matches(web, LangFilter.Fr))
        assertTrue(SourceFacts.matches(StreamSource("e", "Film VOSTFR", "u", "o"), LangFilter.Vo))
        assertEquals(55, truncName(remux.filename!!).length)
        assertEquals("court.mkv", truncName("court.mkv"))
    }

    @Test fun raisonDuChoix() {
        val light = StreamSource("l", "Film 2160p WEB-DL", "u", "o", language = "fr", bitrateKbps = 15_000, cached = true)
        assertEquals("Meilleure VF disponible · 4K légère (≈ 15 Mb/s), déjà en cache", SourceFacts.reason(light, 120))
        assertEquals("Meilleure VO disponible", SourceFacts.reason(StreamSource("o", "Film", "u", "o"), 120))
    }

    private val arb = arbitrary {
        StreamSource(
            "s${Arb.int(0..99).bind()}", Arb.element(listOf("Film 2160p HDR", "1080p VFF", "720p MULTI", "VOSTFR", "⚡ 4K DV")).bind(), "u",
            Arb.element(listOf("A", "B", "C")).bind(), sizeBytes = Arb.long(1L..80_000_000_000L).orNull().bind(), cached = Arb.boolean().orNull().bind(),
        )
    }

    @Test fun filtresSousEnsembleEtTriPermutation() = runBlocking<Unit> {
        val cfg = PropTestConfig(seed = 20261216L, iterations = 300)
        checkAll(cfg, Arb.list(arb, 0..10), Arb.set(Arb.element(SourceGroup.entries), 0..3), Arb.boolean(), Arb.element(SourceSort.entries)) { list, groups, hdr, sort ->
            val shown = SourceFacts.applyFilters(list, SourceFilters(groups = groups, hdrOnly = hdr))
            assertTrue(list.containsAll(shown))
            assertTrue(shown.all { (groups.isEmpty() || SourceFacts.group(it) in groups) && (!hdr || SourceFacts.hdr(it).isNotEmpty()) })
            assertEquals(list.sortedBy { it.hashCode() }, SourceFacts.sort(list, sort, 120).sortedBy { it.hashCode() })
            assertEquals(list.size, SourceFacts.groups(list).sumOf { it.second.size })
        }
    }
}
