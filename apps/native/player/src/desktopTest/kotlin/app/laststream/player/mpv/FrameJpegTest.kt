package app.laststream.player.mpv

import org.jetbrains.skia.Color
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import org.jetbrains.skia.Surface
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** Capture du lecteur bureau (« Qui est à l'écran ? ») : réduite sans être agrandie, rendue en JPEG. */
class FrameJpegTest {
    private fun png(w: Int, h: Int): ByteArray = Surface.makeRasterN32Premul(w, h).use { s ->
        s.canvas.clear(Color.makeRGB(200, 40, 40))
        s.makeImageSnapshot().use { it.encodeToData(EncodedImageFormat.PNG)!!.bytes }
    }

    @Test
    fun tailles() {
        assertEquals(1280 to 720, FrameJpeg.size(1920, 1080, 1280))
        assertEquals(640 to 360, FrameJpeg.size(640, 360, 1280))
        assertEquals(0 to 0, FrameJpeg.size(0, 10, 1280))
        assertEquals(100 to 1, FrameJpeg.size(10_000, 10, 100))
    }

    @Test
    fun captureReduiteEnJpeg() {
        val f = FrameJpeg.scaled(png(1920, 1080), 1280)!!
        assertEquals(1280, f.width)
        assertEquals(720, f.height)
        assertTrue(f.jpeg[0] == 0xFF.toByte() && f.jpeg[1] == 0xD8.toByte(), "JPEG")
        Image.makeFromEncoded(f.jpeg).use { assertEquals(1280, it.width) }
        val small = FrameJpeg.scaled(png(320, 200), 1280)!!
        assertEquals(320, small.width)
        assertFailsWith<IllegalArgumentException> { FrameJpeg.scaled(ByteArray(10), 1280) }
    }
}
