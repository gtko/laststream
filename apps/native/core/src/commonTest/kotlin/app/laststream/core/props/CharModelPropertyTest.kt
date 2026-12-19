package app.laststream.core.props

import app.laststream.core.model.faces.CharModel
import app.laststream.core.model.faces.CharNames
import app.laststream.core.model.faces.CharScore
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.Pixels
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.float
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés des calculs des personnages dessinés ou numériques (CharModel, CharNames). */
class CharModelPropertyTest {
    private val unitF = Arb.float(0f, 1f, includeNaNs = false)
    private val box = arbitrary {
        FaceBox(Arb.float(0f, 600f, includeNaNs = false).bind(), Arb.float(0f, 600f, includeNaNs = false).bind(), Arb.float(1f, 300f, includeNaNs = false).bind(), Arb.float(1f, 300f, includeNaNs = false).bind())
    }

    @Test
    fun tetesTrieesSansDoublonEtAuDessusDuSeuil() = runTest {
        checkAll(PROPS, Arb.int(0..30), Arb.float(0.1f, 2f, includeNaNs = false), Arb.int()) { n, scale, seed ->
            val r = kotlin.random.Random(seed)
            val out = FloatArray(5 * n) { i -> if (i >= 4 * n) r.nextFloat() else r.nextFloat() * 640f }
            val heads = CharModel.parseHeads(out, n, scale)
            assertTrue(heads.size <= CharModel.MAX_HEADS)
            assertTrue(heads.all { it.score >= CharModel.HEAD_THRESHOLD })
            assertTrue(heads.zipWithNext().all { (a, b) -> a.score >= b.score })
            for (i in heads.indices) for (j in i + 1 until heads.size) assertTrue(FaceGeometry.iou(heads[i].box, heads[j].box) < 0.5f)
        }
    }

    @Test
    fun carreDeTeteDansLImage() = runTest {
        checkAll(PROPS, box, Arb.int(1..1920), Arb.int(1..1080)) { b, w, h ->
            val sq = CharModel.headSquare(b, w, h)
            assertTrue(sq.x >= 0f && sq.y >= 0f)
            assertTrue(sq.right <= w + 1e-3f && sq.bottom <= h + 1e-3f)
        }
    }

    @Test
    fun empreinteDeNormeUn() = runTest {
        checkAll(PROPS, Arb.int(1..6), Arb.int()) { tokens, seed ->
            val r = kotlin.random.Random(seed)
            val hidden = FloatArray(tokens * CharModel.HIDDEN) { r.nextFloat() - 0.5f }
            val v = CharModel.pooled(hidden, tokens)
            assertEquals(CharModel.EMB_DIM, v.size)
            assertTrue(abs(FaceVectors.dot(v, v) - 1f) < 1e-3f)
        }
    }

    @Test
    fun verdictEtRessemblance() = runTest {
        val scores = Arb.list(unitF, 0..6).map { l -> l.mapIndexed { i, s -> CharScore("k$i", s) }.sortedByDescending { it.score } }
        checkAll(PROPS, scores) { ranked ->
            val v = CharModel.verdict(ranked)
            if (v.key != null) {
                assertEquals(ranked[0].key, v.key)
                assertTrue(ranked[0].score >= CharModel.MIN_SCORE && v.margin >= CharModel.MARGIN)
                assertEquals(v.margin < CharModel.SURE_MARGIN, v.likely)
            }
            ranked.forEach { assertTrue(CharModel.likeness(it.score) in 0..100) }
        }
        assertNull(CharModel.verdict(emptyList()).key)
        assertEquals(0, CharModel.likeness(Float.NaN))
        assertTrue(CharModel.likeness(0.8f) > CharModel.likeness(0.6f))
    }

    @Test
    fun rangDuPlusAuMoinsRessemblant() = runTest {
        val vec = Arb.list(Arb.float(-1f, 1f, includeNaNs = false), 4..4).map { FaceVectors.unit(it.toFloatArray()) }
        checkAll(PROPS, vec, Arb.list(vec, 0..5)) { v, refs ->
            val ranked = CharModel.rank(v, refs.mapIndexed { i, r -> "k$i" to listOf(r) }.toMap() + ("vide" to emptyList()))
            assertEquals(refs.size, ranked.size)
            assertTrue(ranked.zipWithNext().all { (a, b) -> a.score >= b.score })
        }
    }

    @Test
    fun plansEtCarresDEntree() = runTest {
        checkAll(PROPS, Arb.int(1..30), Arb.int(1..30), Arb.int()) { w, h, seed ->
            val r = kotlin.random.Random(seed)
            val px = Pixels(w, h, IntArray(w * h) { r.nextInt() or (0xFF shl 24) })
            val planes = CharModel.rgbPlanes(px, false)
            assertTrue(planes.size == 3 * w * h && planes.all { it in 0f..1f })
            val (sq, scale) = CharModel.square(px, 64)
            assertEquals(64, sq.width)
            assertTrue(scale > 0f)
            assertEquals(CharModel.EMB_SIZE, CharModel.embedInput(px, FaceBox(0f, 0f, w.toFloat(), h.toFloat())).width)
        }
        val gray = CharModel.square(Pixels(2, 1, intArrayOf(-1, -1)), 4).first
        assertEquals(0xFF727272.toInt(), gray[0, 3], "fond gris 114")
        assertEquals(CharModel.EMB_SIZE, CharModel.embedInput(Pixels(4, 4, IntArray(16)), FaceBox(10f, 10f, 0f, 0f)).height)
    }

    @Test
    fun memeNomSymetriqueEtReflexif() = runTest {
        val name = Arb.string(0..20)
        checkAll(PROPS, name, name) { a, b ->
            assertEquals(CharNames.sameName(a, b), CharNames.sameName(b, a))
            if (a.isNotBlank()) assertTrue(CharNames.sameName(a, a))
            assertTrue(CharNames.tokens(a).all { it.length >= 3 })
        }
    }
}
