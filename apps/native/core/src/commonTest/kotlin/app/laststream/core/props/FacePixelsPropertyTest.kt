package app.laststream.core.props

import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FacePixels
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.Pixels
import app.laststream.core.repo.NoFaceRepository
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.int
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertSame
import kotlin.test.assertTrue

/** Concept 9 — propriétés de la préparation des images (FacePixels) et du port sans reconnaissance (NoFaceRepository). */
class FacePixelsPropertyTest {
    private val image = arbitrary {
        val w = Arb.int(1..40).bind()
        val h = Arb.int(1..40).bind()
        val seed = Arb.int().bind()
        Pixels(w, h, IntArray(w * h) { (0xFF shl 24) or ((it * 2654435761L + seed).toInt() and 0xFFFFFF) })
    }

    @Test
    fun mirroirEtDemiTourInvolutifs() = runTest {
        checkAll(PROPS, image) { p ->
            assertTrue(FacePixels.mirror(FacePixels.mirror(p)).argb.contentEquals(p.argb))
            assertTrue(FacePixels.rotate180(FacePixels.rotate180(p)).argb.contentEquals(p.argb))
            assertEquals(p[0, 0], FacePixels.mirror(p)[p.width - 1, 0])
            assertEquals(p[0, 0], FacePixels.rotate180(p)[p.width - 1, p.height - 1])
        }
    }

    @Test
    fun recadrageEtTaille() = runTest {
        checkAll(PROPS, image, Arb.int(-10..50), Arb.int(-10..50), Arb.int(0..60), Arb.int(0..60)) { p, x, y, w, h ->
            val c = FacePixels.crop(p, x, y, w, h)
            assertTrue(c.width <= p.width && c.height <= p.height && c.width <= w && c.height <= h)
            if (c.width > 0 && c.height > 0) assertEquals(p[x.coerceIn(0, p.width), y.coerceIn(0, p.height)], c[0, 0])
            val r = FacePixels.resize(p, w + 1, h + 1)
            assertEquals((w + 1) * (h + 1), r.argb.size)
            assertSame(p, FacePixels.resize(p, p.width, p.height))
            val l = FacePixels.limitWidth(p, 16)
            assertTrue(l.width <= 16 || l === p)
            val box = FacePixels.cropBox(p, FaceBox(0f, 0f, p.width.toFloat(), p.height.toFloat()))
            assertTrue(box.argb.contentEquals(p.argb))
        }
    }

    @Test
    fun bandesNoiresEtTenseur() = runTest {
        checkAll(PROPS, image, Arb.int(8..64)) { p, size ->
            val (sq, scale) = FacePixels.letterbox(p, size)
            assertEquals(size, sq.width)
            assertEquals(size, sq.height)
            assertTrue(scale > 0f)
            if (p.width >= 2 * p.height) assertEquals(0xFF000000.toInt(), sq[size - 1, size - 1])
            val t = FacePixels.bgrPlanes(p)
            assertEquals(3 * p.argb.size, t.size)
            assertEquals((p.argb[0] and 0xFF).toFloat(), t[0])
            assertEquals(((p.argb[0] shr 16) and 0xFF).toFloat(), t[2 * p.argb.size])
            assertTrue(FacePixels.meanLuma(p) in 0f..255f)
        }
    }

    @Test
    fun niveauxEtAlignement() = runTest {
        checkAll(PROPS, image) { p ->
            val lv = FacePixels.autoLevels(p)
            assertEquals(p.argb.size, lv.argb.size)
            val grey = Pixels.filled(p.width, p.height, 0xFF808080.toInt())
            assertSame(grey, FacePixels.autoLevels(grey))
            val a = FacePixels.aligned(p, FaceGeometry.TEMPLATE_112, 16)
            assertEquals(256, a.argb.size)
        }
        val big = Pixels.filled(112, 112, 0xFF336699.toInt())
        assertEquals(0xFF336699.toInt(), FacePixels.aligned(big, FaceGeometry.TEMPLATE_112)[56, 56])
        assertEquals(0f, FacePixels.meanLuma(Pixels(0, 0, IntArray(0))))
        assertFailsWith<IllegalArgumentException> { Pixels(2, 2, IntArray(3)) }
    }

    @Test
    fun sansReconnaissance() = runTest {
        checkAll(PROPS, Arb.int(1..1000)) { id ->
            assertFalse(NoFaceRepository.supported)
            assertFalse(NoFaceRepository.installed())
            assertEquals(0L, NoFaceRepository.downloadBytes)
            assertFailsWith<UnsupportedOperationException> { NoFaceRepository.identify(ByteArray(1), FaceTitle("movie", "$id")) }
            NoFaceRepository.learn("$id", emptyList())
            NoFaceRepository.warm(FaceTitle("tv", "$id"))
            NoFaceRepository.forget()
        }
    }
}
