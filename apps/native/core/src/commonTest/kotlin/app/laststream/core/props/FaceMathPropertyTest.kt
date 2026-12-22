package app.laststream.core.props

import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceDetection
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FacePoint
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.Similarity
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.float
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés des calculs de visages : FaceVectors (cosinus, distance) et FaceGeometry (NMS, tuiles, similitude). */
class FaceMathPropertyTest {
    private val vector = Arb.list(Arb.float(-1f, 1f, includeNaNs = false), 8..8).map { it.toFloatArray() }
    private val box = arbitrary {
        FaceBox(Arb.float(0f, 1000f, includeNaNs = false).bind(), Arb.float(0f, 1000f, includeNaNs = false).bind(), Arb.float(1f, 300f, includeNaNs = false).bind(), Arb.float(1f, 300f, includeNaNs = false).bind())
    }
    private val detection = arbitrary { FaceDetection(box.bind(), Arb.float(0f, 1f, includeNaNs = false).bind(), emptyList()) }

    private fun close(a: Float, b: Float, eps: Float = 1e-3f) = abs(a - b) <= eps

    @Test
    fun cosinusBorneEtSymetrique() = runTest {
        checkAll(PROPS, vector, vector) { a, b ->
            val c = FaceVectors.cosine(a, b)
            assertTrue(c in -1.001f..1.001f)
            assertTrue(close(c, FaceVectors.cosine(b, a)))
            if (a.any { it != 0f }) {
                assertTrue(close(FaceVectors.distance(a, a), 0f))
                assertTrue(close(FaceVectors.dot(FaceVectors.unit(a), FaceVectors.unit(a)), 1f))
            }
            val d = FaceVectors.distance(a, b)
            assertTrue(d >= -1e-4f && d <= 2 * FaceVectors.SFACE_SCALE + 1e-4f)
            val m = FaceVectors.merged(a, b)
            assertTrue(m.all { it == 0f } || close(FaceVectors.dot(m, m), 1f))
        }
    }

    @Test
    fun ressemblanceDecroitAvecLaDistance() = runTest {
        checkAll(PROPS, Arb.float(0f, 2f, includeNaNs = false), Arb.float(0f, 2f, includeNaNs = false)) { x, y ->
            val (lo, hi) = if (x <= y) x to y else y to x
            assertTrue(FaceVectors.likeness(lo) >= FaceVectors.likeness(hi))
            assertTrue(FaceVectors.likeness(lo) in 0..100)
        }
        assertEquals(100, FaceVectors.likeness(0.4f))
        assertEquals(0, FaceVectors.likeness(0.8f))
        assertEquals(0f, FaceVectors.cosine(floatArrayOf(0f, 0f), floatArrayOf(1f, 0f)))
    }

    @Test
    fun recouvrementsBornes() = runTest {
        checkAll(PROPS, box, box) { a, b ->
            val iou = FaceGeometry.iou(a, b)
            val ov = FaceGeometry.overlapRatio(a, b)
            assertTrue(iou in 0f..1.0001f && ov in 0f..1.0001f)
            assertTrue(ov >= iou - 1e-4f)
            assertTrue(close(iou, FaceGeometry.iou(b, a)))
            assertTrue(close(FaceGeometry.iou(a, a), 1f))
            assertTrue(close(FaceGeometry.iou(a, a.shifted(a.width + 1, 0f)), 0f))
        }
    }

    @Test
    fun nmsGardeLesPlusSursSansDoublon() = runTest {
        checkAll(PROPS, Arb.list(detection, 0..20), Arb.int(1..10)) { found, max ->
            val kept = FaceGeometry.nms(found, 0.3f, max)
            assertTrue(kept.size <= max && kept.size <= found.size)
            for (i in kept.indices) for (j in i + 1 until kept.size) assertTrue(FaceGeometry.iou(kept[i].box, kept[j].box) <= 0.3f)
            if (found.isNotEmpty()) assertEquals(found.maxOf { it.score }, kept.first().score)
            assertTrue(kept.zipWithNext().all { (x, y) -> x.score >= y.score })
        }
    }

    @Test
    fun tuilesCouvrentLImage() = runTest {
        checkAll(PROPS, Arb.int(1..4000), Arb.int(1..3000)) { w, h ->
            val t = FaceGeometry.tiles(w, h)
            if (w <= 768 && h <= 768) assertTrue(t.isEmpty())
            for (tile in t) assertTrue(tile.x >= 0 && tile.y >= 0 && tile.right <= w + 0.5f && tile.bottom <= h + 0.5f)
            if (t.isNotEmpty()) {
                assertTrue(t.maxOf { it.right } >= w - 0.5f && t.maxOf { it.bottom } >= h - 0.5f)
                assertTrue(t.any { it.x == 0f && it.y == 0f })
            }
        }
    }

    @Test
    fun similitudeRetrouveLaTransformation() = runTest {
        checkAll(PROPS, Arb.float(0.2f, 4f, includeNaNs = false), Arb.float(-3f, 3f, includeNaNs = false), Arb.float(-200f, 200f, includeNaNs = false), Arb.float(-200f, 200f, includeNaNs = false)) { s, angle, tx, ty ->
            val t = Similarity(s * cos(angle), s * sin(angle), tx, ty)
            val dst = FaceGeometry.TEMPLATE_112.map(t::apply)
            val found = FaceGeometry.similarity(FaceGeometry.TEMPLATE_112, dst)
            FaceGeometry.TEMPLATE_112.zip(dst).forEach { (p, q) ->
                val r = found.apply(p)
                assertTrue(close(r.x, q.x, 0.05f * s + 0.05f) && close(r.y, q.y, 0.05f * s + 0.05f))
                val back = found.inverse().apply(r)
                assertTrue(close(back.x, p.x, 0.05f) && close(back.y, p.y, 0.05f))
            }
        }
        assertEquals(Similarity(1f, 0f, 0f, 0f), Similarity(0f, 0f, 3f, 4f).inverse())
        assertEquals(Similarity(1f, 0f, 0f, 0f), FaceGeometry.similarity(emptyList(), emptyList()))
    }

    @Test
    fun placeALEcranDansLaSurface() = runTest {
        checkAll(PROPS, box, Arb.int(100..4000), Arb.int(100..3000), Arb.int(100..3000), Arb.int(100..2000)) { b, sw, sh, vw, vh ->
            val src = FaceBox(0f, 0f, sw.toFloat(), sh.toFloat())
            val full = FaceGeometry.onScreen(src, sw.toFloat(), sh.toFloat(), vw.toFloat(), vh.toFloat())
            assertTrue(full.x >= -0.5f && full.y >= -0.5f && full.right <= vw + 0.5f && full.bottom <= vh + 0.5f)
            assertTrue(close(full.width, vw.toFloat(), 0.5f) || close(full.height, vh.toFloat(), 0.5f))
            val p = FaceGeometry.onScreen(FacePoint(b.x, b.y), sw.toFloat(), sh.toFloat(), vw.toFloat(), vh.toFloat())
            val q = FaceGeometry.onScreen(b, sw.toFloat(), sh.toFloat(), vw.toFloat(), vh.toFloat())
            assertTrue(close(p.x, q.x) && close(p.y, q.y))
            val pad = FaceGeometry.padded(b, 0.3f, sw, sh)
            if (b.right <= sw && b.bottom <= sh) assertTrue(pad.x >= 0 && pad.y >= 0 && pad.right <= sw + 1e-3f && pad.bottom <= sh + 1e-3f)
        }
        assertEquals(FaceBox(0f, 0f, 0f, 0f), FaceGeometry.onScreen(FaceBox(1f, 1f, 1f, 1f), 0f, 10f, 10f, 10f))
    }

    @Test
    fun profilEtVisagePlausible() = runTest {
        val face = FaceGeometry.TEMPLATE_112
        val square = FaceBox(0f, 0f, 112f, 112f)
        assertTrue(FaceGeometry.plausible(face, square))
        assertTrue(!FaceGeometry.isProfile(face))
        assertTrue(!FaceGeometry.plausible(face.take(4), square))
        assertTrue(!FaceGeometry.isProfile(face.take(2)))
        checkAll(PROPS, Arb.float(-60f, 60f, includeNaNs = false)) { dx ->
            val turned = face.mapIndexed { i, p -> if (i == 2) FacePoint(p.x + dx, p.y) else p }
            val nose = 56.0252f + dx
            if (nose < 38.2946f - 3.6f || nose > 73.5318f + 3.6f) assertTrue(FaceGeometry.isProfile(turned))
            if (abs(dx) < 10f) assertTrue(!FaceGeometry.isProfile(turned))
            val upside = turned.map { FacePoint(it.x, 112f - it.y) }
            assertTrue(!FaceGeometry.plausible(upside, square))
        }
    }
}
