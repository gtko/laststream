package app.laststream.core.props

import app.laststream.core.model.SceneGate
import app.laststream.core.model.SensitiveCategory
import app.laststream.core.model.SensitiveHead
import app.laststream.core.model.SensitiveScoring
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.pair
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Scènes sensibles (core/model/SensitiveScenes.kt) : porte anti-clignotement et notes par catégorie. */
class SensitivePropertyTest {
    private val categories = Arb.int(0..15).map { bits -> SensitiveCategory.entries.filter { bits shr it.ordinal and 1 == 1 }.toSet() }

    /** Masqué si et seulement si une image a été signalée depuis moins de deux secondes. */
    @Test
    fun masqueJusteCeQuIlFaut() = runTest {
        checkAll(Arb.list(Arb.pair(Arb.long(1L..3_000L), categories), 1..40)) { steps ->
            val gate = SceneGate()
            var now = 10_000L
            var last: Long? = null
            for ((dt, hits) in steps) {
                now += dt
                val d = gate.push(hits, now)
                if (hits.isNotEmpty()) last = now
                assertEquals(last != null && now - last < SceneGate.HOLD_MS, d.hidden)
                assertEquals(d.hidden, d.reasons.isNotEmpty())
                assertTrue(d.reasons.containsAll(hits))
            }
            gate.reset()
            assertFalse(gate.state(now).hidden)
        }
    }

    /** Les raisons s'ajoutent pendant une même scène, et repartent de zéro à la suivante. */
    @Test
    fun raisonsDUneScene() {
        val gate = SceneGate()
        gate.push(setOf(SensitiveCategory.Nudity), 1_000)
        assertEquals(setOf(SensitiveCategory.Nudity, SensitiveCategory.Blood), gate.push(setOf(SensitiveCategory.Blood), 2_500).reasons)
        assertTrue(gate.state(4_499).hidden)
        assertFalse(gate.state(4_500).hidden)
        assertEquals(setOf(SensitiveCategory.Monster), gate.push(setOf(SensitiveCategory.Monster), 9_000).reasons)
    }

    /** La note est une probabilité, ne dépend pas de l'échelle de l'empreinte, et seules les catégories voulues sortent. */
    @Test
    fun notes() = runTest {
        val value = Arb.int(-100..100).map { it / 100f }
        checkAll(Arb.list(value, 8..8), Arb.list(value, 8..8), Arb.int(1..50), categories, Arb.boolean()) { emb, w, k, wanted, low ->
            val head = SensitiveHead(w.toFloatArray(), -0.5, if (low) 0.0 else 1.1)
            val e = emb.toFloatArray()
            val s = SensitiveScoring.score(e, head)
            assertTrue(s in 0.0..1.0)
            assertTrue(abs(s - SensitiveScoring.score(FloatArray(8) { e[it] * k }, head)) < 1e-4)
            assertEquals(if (low) wanted else emptySet(), SensitiveScoring.flagged(e, SensitiveCategory.entries.associateWith { head }, wanted))
        }
    }

    /** Couleurs rangées en trois plans rouge, vert, bleu ; l'opacité est ignorée. */
    @Test
    fun tenseur() = runTest {
        val n = SensitiveScoring.SIZE * SensitiveScoring.SIZE
        checkAll(8, Arb.int(0..0xFFFFFF), Arb.int(0 until n)) { rgb, at ->
            val px = IntArray(n).also { it[at] = rgb }
            val t = SensitiveScoring.tensor(px)
            assertEquals(3 * n, t.size)
            val black = SensitiveScoring.tensor(IntArray(n))
            val scale = floatArrayOf(0.26862954f, 0.26130258f, 0.27577711f)
            for (c in 0..2) {
                val v = (rgb shr (16 - 8 * c)) and 0xFF
                assertTrue(abs((t[c * n + at] - black[c * n + at]) * scale[c] * 255f - v) < 0.05f)
            }
        }
        assertFailsWith<IllegalArgumentException> { SensitiveScoring.tensor(IntArray(3)) }
    }

    @Test
    fun categoriesDuReglage() {
        assertEquals(setOf(SensitiveCategory.Blood), SensitiveCategory.of(listOf("blood", "inconnu")))
        assertEquals(SensitiveCategory.entries.toSet(), SensitiveCategory.of(SensitiveCategory.entries.map { it.id }))
    }
}
