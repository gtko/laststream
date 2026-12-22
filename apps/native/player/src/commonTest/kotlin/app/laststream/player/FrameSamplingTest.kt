package app.laststream.player

import io.kotest.property.Arb
import io.kotest.property.arbitrary.int
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Image réduite pour l'analyse des scènes sensibles, et zone de la vidéo dans la surface. */
class FrameSamplingTest {
    private fun rgbx(w: Int, h: Int, color: (Int, Int) -> Int) = ByteArray(4 * w * h) { i ->
        val c = color(i / 4 % w, i / 4 / w)
        if (i % 4 == 3) 0 else (c shr (16 - 8 * (i % 4))).toByte()
    }

    /** Une image unie reste de la même couleur, opaque, quelles que soient les tailles. */
    @Test
    fun uneCouleurUnieResteLaMeme() = runTest {
        checkAll(60, Arb.int(1..90), Arb.int(1..90), Arb.int(1..40), Arb.int(0..0xFFFFFF)) { w, h, size, c ->
            val out = FrameSampling.fromRgbx(rgbx(w, h) { _, _ -> c }, w, h, size)!!
            assertEquals(size * size, out.size)
            assertTrue(out.all { it == (0xFF shl 24) or c })
        }
    }

    @Test
    fun lesCoinsGardentLeurPlace() {
        val out = FrameSampling.fromRgbx(rgbx(64, 32) { x, y -> if (x < 32) (if (y < 16) 0xFF0000 else 0x00FF00) else 0x0000FF }, 64, 32, 4)!!
        assertEquals(listOf(0xFF0000, 0x00FF00, 0x0000FF), listOf(out[0], out[12], out[15]).map { it and 0xFFFFFF })
    }

    @Test
    fun uneImageIncompleteEstRefusee() {
        assertNull(FrameSampling.fromRgbx(ByteArray(10), 4, 4, 2))
        assertNull(FrameSampling.fromRgbx(ByteArray(0), 0, 4, 2))
        assertNull(FrameSampling.fromRgbx(ByteArray(64), 4, 4, 0))
    }

    /** La zone tient dans la surface, y est centrée et touche deux bords opposés. */
    @Test
    fun zoneDeLaVideo() = runTest {
        checkAll(Arb.int(1..4000), Arb.int(1..4000), Arb.int(1..4000), Arb.int(1..4000)) { sw, sh, vw, vh ->
            val a = FrameSampling.videoArea(sw, sh, vw, vh)!!
            assertTrue(a.left >= 0 && a.top >= 0 && a.right <= sw && a.bottom <= sh && a.right > a.left && a.bottom > a.top)
            assertTrue(a.right - a.left >= sw - 1 || a.bottom - a.top >= sh - 1)
            assertTrue(kotlin.math.abs(a.left - (sw - a.right)) <= 1 && kotlin.math.abs(a.top - (sh - a.bottom)) <= 1)
        }
        assertEquals(FrameArea(0, 60, 1920, 1020), FrameSampling.videoArea(1920, 1080, 1920, 960))
        assertEquals(FrameArea(0, 0, 800, 600), FrameSampling.videoArea(800, 600, 0, 0))
        assertNull(FrameSampling.videoArea(0, 600, 16, 9))
    }
}
