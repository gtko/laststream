package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Source « Recommandée » équilibrée : 4K légère plutôt que REMUX de 70 Go (retour de gregoire, 16/12). */
class SourceBalanceTest {
    private val props = PropTestConfig(seed = 20261216L, iterations = 400)
    private val gb = 1_000_000_000L

    private fun src(id: String, label: String, sizeGb: Double?, score: Double, filename: String? = null) =
        StreamSource(id, label, "https://cdn.test/$id", "o", quality = null, sizeBytes = sizeGb?.let { (it * gb).toLong() }, filename = filename, score = score)

    @Test fun remux4kDe70GoNEstPlusRecommande() {
        val remux = src("remux", "Film 2160p BluRay REMUX HDR", 70.0, 990.0)
        val web = src("web", "Film 2160p WEB-DL HEVC", 14.0, 900.0)
        val hd = src("hd", "Film 1080p WEB-DL", 4.0, 800.0)
        val ranked = SourceChoice.rank(listOf(remux, hd, web))
        assertEquals(listOf("web", "hd", "remux"), ranked.map { it.id })
        assertEquals("web", SourceChoice.best(listOf(remux, hd, web))?.id)
    }

    @Test fun imagesDisqueEtRemuxReconnus() {
        assertTrue(SourceBalance.isDisc(src("a", "Film.2160p.UHD.BluRay.REMUX", null, 0.0)))
        assertTrue(SourceBalance.isDisc(src("b", "Film", null, 0.0, filename = "Film.2019.iso")))
        assertTrue(SourceBalance.isDisc(src("c", "Film COMPLETE UHD BLURAY", null, 0.0)))
        assertTrue(SourceBalance.isDisc(src("d", "Film BD50", null, 0.0)))
        assertTrue(SourceBalance.isDisc(src("e", "Film BDMV", null, 0.0)))
        assertFalse(SourceBalance.isDisc(src("f", "Film 2160p WEB-DL x265", null, 0.0)))
        assertFalse(SourceBalance.isDisc(src("g", "Remuxed Mixtape Live", null, 0.0)))
    }

    @Test fun debitEstimeEtPlafonds() {
        assertNull(SourceBalance.estKbps(src("a", "x", null, 0.0), 120))
        // 18 Go en 2 h : 20 Mb/s.
        assertEquals(20_000L, SourceBalance.estKbps(src("a", "x", 18.0, 0.0), 120))
        assertEquals(SourceBalance.DEFAULT_MAX_KBPS, SourceBalance.maxKbps(0))
        assertEquals(8_000, SourceBalance.maxKbps(10))
        assertEquals(SourceBalance.DEFAULT_MAX_KBPS, SourceBalance.maxKbps(100))
        assertEquals(0, SourceBalance.bandwidthMbps("auto"))
        assertEquals(20, SourceBalance.bandwidthMbps("20"))
        assertEquals(1080, SourceBalance.capHeight("1080p", 2160))
        assertEquals(1080, SourceBalance.capHeight("2160p", 1080))
        assertEquals(2160, SourceBalance.capHeight("2160p", 0))
        assertEquals(1440, SourceBalance.capHeight("auto", 1440))
        assertEquals(0, SourceBalance.capHeight("auto", 0))
    }

    @Test fun reglageDeDebitRespecte() {
        // Connexion 10 Mb/s : 8 Mb/s utiles, la 4K de 14 Go (15,5 Mb/s) passe derrière le 1080p.
        val web = src("web", "Film 2160p WEB-DL", 14.0, 900.0)
        val hd = src("hd", "Film 1080p WEB-DL", 4.0, 800.0)
        val budget = SourceBudget(maxKbps = SourceBalance.maxKbps(10))
        assertEquals("hd", SourceChoice.rank(listOf(web, hd), budget).first().id)
    }

    @Test fun lourdesSeulesRestentProposees() {
        val remux = src("remux", "Film 2160p REMUX", 70.0, 990.0)
        assertEquals("remux", SourceChoice.best(listOf(remux))?.id)
    }

    private val source = arbitrary {
        val n = Arb.int(0..60).bind()
        StreamSource(
            id = "s$n",
            label = Arb.element(listOf("Film 2160p REMUX", "Film 2160p WEB-DL", "Film 1080p BluRay", "Film.iso", "720p", "4K HDR", "")).bind(),
            url = "https://cdn.test/$n",
            origin = "o",
            quality = Arb.element(listOf("2160p", "1080p", "720p")).orNull().bind(),
            sizeBytes = Arb.long(1_000_000L..90 * gb).orNull().bind(),
            score = Arb.numericDouble(0.0, 1000.0).bind(),
        )
    }

    @Test fun classementEquilibreProprietes() = runBlocking<Unit> {
        checkAll(props, Arb.list(source, 0..14), Arb.element(listOf(0, 1080, 2160)), Arb.element(listOf(0, 5, 20, 100))) { list, max, bw ->
            val budget = SourceBudget(maxHeight = max, maxKbps = SourceBalance.maxKbps(bw))
            val ranked = SourceChoice.rank(list, budget)
            // Permutation : aucune source perdue ni ajoutée.
            assertEquals(list.sortedBy { it.hashCode() }, ranked.sortedBy { it.hashCode() })
            val fits = { s: StreamSource -> max <= 0 || SourceChoice.heightOf(s) <= max }
            val light = { s: StreamSource -> SourceBalance.isBalanced(s, budget.minutes, budget.maxKbps) }
            // Ordre lexicographique (dans le plafond, équilibrée, score).
            ranked.zipWithNext().forEach { (a, b) ->
                assertTrue(fits(a) || !fits(b))
                if (fits(a) == fits(b)) assertTrue(light(a) || !light(b))
                if (fits(a) == fits(b) && light(a) == light(b)) assertTrue(a.score >= b.score)
            }
            // Jamais un REMUX / ISO d'office quand une source équilibrée tient dans le plafond.
            val first = ranked.firstOrNull()
            if (first != null && list.any { fits(it) && light(it) }) {
                assertFalse(SourceBalance.isDisc(first))
                val kbps = SourceBalance.estKbps(first, budget.minutes)
                assertTrue(kbps == null || kbps <= budget.maxKbps)
            }
        }
    }

    @Test fun plafondDeDebitMonotone() = runBlocking<Unit> {
        checkAll(props, source, Arb.int(1..200), Arb.int(1..200)) { s, a, b ->
            val lo = minOf(a, b) * 1000
            val hi = maxOf(a, b) * 1000
            // Relever le plafond ne rend jamais une source « lourde ».
            if (SourceBalance.isBalanced(s, 120, lo)) assertTrue(SourceBalance.isBalanced(s, 120, hi))
            assertTrue(SourceBalance.maxKbps(a) <= SourceBalance.DEFAULT_MAX_KBPS)
        }
    }
}

class SourceBalanceServerTest {
    @Test fun debitEtTypeDuServeurPrioritaires() {
        val s = StreamSource("a", "Film 2160p", "u", "o", sizeBytes = 1_000_000L, bitrateKbps = 60_000, sourceType = "BluRay REMUX")
        assertEquals(60_000L, SourceBalance.estKbps(s, 120))
        assertTrue(SourceBalance.isDisc(s))
        assertFalse(SourceBalance.isBalanced(s, 120, SourceBalance.DEFAULT_MAX_KBPS))
    }
}
