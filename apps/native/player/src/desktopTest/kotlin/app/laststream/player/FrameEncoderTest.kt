package app.laststream.player

import app.laststream.player.mpv.FrameEncoder
import app.laststream.player.mpv.SwVideoRenderer
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.ColorAlphaType
import org.jetbrains.skia.ColorType
import org.jetbrains.skia.ImageInfo
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import javax.imageio.ImageIO
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FrameEncoderTest {
    @Test
    fun encodageJpegRedimensionneEtRespecteLeBudget() {
        val big = BufferedImage(1280, 720, BufferedImage.TYPE_INT_RGB)
        val g = big.createGraphics()
        g.color = Color(30, 40, 60)
        g.fillRect(0, 0, 1280, 720)
        g.color = Color(220, 175, 145)
        g.fillOval(500, 160, 280, 360)
        g.dispose()

        val frame = FrameEncoder.encodeImage(big, maxWidth = 640, maxBytes = 42_000)
        assertEquals(640, frame.width)
        assertEquals(360, frame.height)
        assertTrue(frame.jpeg.isNotEmpty() && frame.jpeg.size <= 42_000, "JPEG size=${frame.jpeg.size}")
        // En-tête SOI JPEG (0xFF 0xD8)
        assertEquals(0xFF.toByte(), frame.jpeg[0])
        assertEquals(0xD8.toByte(), frame.jpeg[1])

        // Image très bruitée : reste sous AI_MAX_BYTES (pour rester sous 60 000 car. base64)
        val rng = Random(42)
        val noisy = BufferedImage(960, 540, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until noisy.height) {
            for (x in 0 until noisy.width) {
                noisy.setRGB(x, y, rng.nextInt(0x1000000))
            }
        }
        val noisyFrame = FrameEncoder.encodeImage(noisy, maxWidth = 640, maxBytes = FrameEncoder.AI_MAX_BYTES)
        assertTrue(noisyFrame.jpeg.size <= FrameEncoder.AI_MAX_BYTES, "noisy JPEG size=${noisyFrame.jpeg.size}")

        // Ne jamais agrandir une petite image
        val small = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val smallFrame = FrameEncoder.encodeImage(small, maxWidth = 640)
        assertEquals(320, smallFrame.width)
        assertEquals(180, smallFrame.height)
    }

    @Test
    fun encodageDepuisTamponRgbxEtBgraPreserveOrdreCanaux() {
        val w = 32
        val h = 24
        // Pixel pur rouge en RGBX : R=220, G=30, B=40, X=255
        val rgbx = ByteArray(w * h * 4)
        val bgra = ByteArray(w * h * 4)
        for (i in 0 until w * h) {
            val o = i * 4
            rgbx[o] = 220.toByte(); rgbx[o + 1] = 30.toByte(); rgbx[o + 2] = 40.toByte(); rgbx[o + 3] = 255.toByte()
            bgra[o] = 40.toByte(); bgra[o + 1] = 30.toByte(); bgra[o + 2] = 220.toByte(); bgra[o + 3] = 255.toByte()
        }
        val rgbxFrame = FrameEncoder.encodeRgbx(rgbx, w, h)
        val bgraFrame = FrameEncoder.encodeBgra(bgra, w, h)
        assertNotNull(rgbxFrame)
        assertNotNull(bgraFrame)
        assertEquals(w, rgbxFrame.width)
        assertEquals(h, rgbxFrame.height)

        for (frame in listOf(rgbxFrame, bgraFrame)) {
            val decoded = ImageIO.read(ByteArrayInputStream(frame.jpeg))
            val c = Color(decoded.getRGB(w / 2, h / 2))
            assertTrue(c.red > 190 && c.green < 60 && c.blue < 70, "Canaux inversés : $c")
        }
        assertNull(FrameEncoder.encodeRgbx(ByteArray(4), w, h))
        assertNull(FrameEncoder.encodeRgbx(rgbx, 0, h))
        assertNull(FrameEncoder.encodeBgra(ByteArray(4), w, h))
    }

    @Test
    fun lectureBitmapSkiaRgb888xAvecDecalageAlignement() {
        val w = 40
        val h = 30
        val shiftPx = 4
        val totalW = w + SwVideoRenderer.ALIGN_PADDING_PX
        val info = ImageInfo(totalW, h, ColorType.RGB_888X, ColorAlphaType.OPAQUE)
        val bmp = Bitmap()
        try {
            assertTrue(bmp.allocPixels(info, totalW * 4))
            val pixels = ByteArray(totalW * h * 4)
            for (y in 0 until h) {
                for (x in shiftPx until shiftPx + w) {
                    val o = (y * totalW + x) * 4
                    // Orange chaud (R=230, G=120, B=30) dans la zone utile ; bleu dans la marge.
                    pixels[o] = 230.toByte()
                    pixels[o + 1] = 120.toByte()
                    pixels[o + 2] = 30.toByte()
                    pixels[o + 3] = 255.toByte()
                }
            }
            assertTrue(bmp.installPixels(info, pixels, totalW * 4))
            val raw = SwVideoRenderer.readRgbxFromBitmap(bmp, w, h, shiftPx)
            assertNotNull(raw)
            assertEquals(w, raw.width)
            assertEquals(h, raw.height)
            val encoded = FrameEncoder.encodeRgbx(raw.rgbx, raw.width, raw.height)
            assertNotNull(encoded)
            val decoded = ImageIO.read(ByteArrayInputStream(encoded.jpeg))
            val c = Color(decoded.getRGB(w / 2, h / 2))
            assertTrue(c.red > 200 && c.green in 90..150 && c.blue < 60, "Couleur Skia altérée : $c")
            assertNull(SwVideoRenderer.readRgbxFromBitmap(bmp, 0, h, 0))
            assertNull(SwVideoRenderer.readRgbxFromBitmap(bmp, w, h, -1))
        } finally {
            bmp.close()
        }
    }

    @Test
    fun poidsDuneCapture() {
        // Envoi à l'IA : 60 000 caractères en base64 au plus ; analyse sur l'appareil : image nette.
        assertEquals(VideoFrame.AI_MAX_BYTES, VideoFrame.maxBytes(VideoFrame.AI_MAX_WIDTH))
        assertEquals(VideoFrame.LOCAL_MAX_BYTES, VideoFrame.maxBytes(1280))
    }
}
