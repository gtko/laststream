package app.laststream.player

import app.laststream.player.mpv.FrameEncoder
import app.laststream.player.mpv.SwVideoRenderer
import kotlinx.coroutines.test.runTest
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

class FaceDetectorAndFrameTest {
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
    fun detecteurBureauSurVisageReelDroitEtRetourne() = runTest {
        val detector = createFaceDetector()
        val uprightImg = loadFaceFixture()
        val uprightFaces = detector.detect(FrameEncoder.encodeImage(uprightImg, maxWidth = 640))
        assertTrue(uprightFaces.isNotEmpty(), "visage droit attendu sur la fixture réelle : $uprightFaces")
        assertTrue(uprightFaces.any { !it.upsideDown }, "au moins un visage droit à 0° attendu : $uprightFaces")

        val flippedImg = rotate180(uprightImg)
        val flippedFaces = detector.detect(FrameEncoder.encodeImage(flippedImg, maxWidth = 640))
        assertTrue(flippedFaces.isNotEmpty(), "visage retourné attendu sur la fixture à 180° : $flippedFaces")
        assertTrue(flippedFaces.any { it.upsideDown }, "la tête à l'envers doit être marquée upsideDown=true : $flippedFaces")
    }

    @Test
    fun detecteurBureauDeuxVisagesEtRejetFauxPositifs() = runTest {
        val detector = createFaceDetector()
        val src = loadFaceFixture()

        // 1. Deux visages côte à côte, triés de gauche à droite
        val twoImg = BufferedImage(src.width * 2, src.height, BufferedImage.TYPE_INT_RGB)
        val g2 = twoImg.createGraphics()
        g2.drawImage(src, 0, 0, null)
        g2.drawImage(src, src.width, 0, null)
        g2.dispose()
        val twoFaces = detector.detect(FrameEncoder.encodeImage(twoImg, maxWidth = 640))
        assertTrue(twoFaces.size >= 2, "deux visages attendus : $twoFaces")
        assertTrue(twoFaces.first().x < twoFaces.last().x)

        // 2. Mur beige uniforme (aucune structure faciale : doit être rejeté)
        val wall = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val gw = wall.createGraphics()
        gw.color = Color(20, 24, 30)
        gw.fillRect(0, 0, 320, 180)
        gw.color = Color(214, 174, 142)
        gw.fillRect(90, 20, 110, 140)
        gw.dispose()
        val wallFaces = detector.detect(FrameEncoder.encodeImage(wall))
        assertTrue(wallFaces.isEmpty(), "un mur beige uniforme ne doit pas être pris pour un visage : $wallFaces")

        // 3. Mur bois/beige texturé (doit être rejeté)
        val textured = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val rng = Random(7)
        for (y in 0 until 180) {
            for (x in 0 until 320) {
                if (x in 110..200 && y in 30..150) {
                    val jitter = rng.nextInt(-22, 23)
                    val r = (210 + jitter).coerceIn(0, 255)
                    val g = (165 + jitter).coerceIn(0, 255)
                    val b = (132 + jitter).coerceIn(0, 255)
                    textured.setRGB(x, y, Color(r, g, b).rgb)
                } else {
                    textured.setRGB(x, y, Color(16, 20, 28).rgb)
                }
            }
        }
        val texturedFaces = detector.detect(FrameEncoder.encodeImage(textured))
        assertTrue(texturedFaces.isEmpty(), "un mur texturé ne doit pas être pris pour un visage : $texturedFaces")

        // 4. Image minuscule (< 16px) rejetée proprement
        assertTrue(PicoFaceDetector.detect(BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB)).isEmpty())
    }

    @Test
    fun detecteurBureauSansVisageEtTamponVide() = runTest {
        val detector = createFaceDetector()
        val dark = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val darkFrame = FrameEncoder.encodeImage(dark)
        assertTrue(detector.detect(darkFrame).isEmpty())
        assertTrue(detector.detect(VideoFrame(0, 0, ByteArray(0))).isEmpty())
    }

    private fun loadFaceFixture(): BufferedImage {
        val stream = requireNotNull(javaClass.getResourceAsStream("/face-fixture.jpg")) { "fixture face-fixture.jpg absente" }
        return stream.use { ImageIO.read(it) }
    }

    private fun rotate180(src: BufferedImage): BufferedImage {
        val dst = BufferedImage(src.width, src.height, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until src.height) {
            for (x in 0 until src.width) {
                dst.setRGB(src.width - 1 - x, src.height - 1 - y, src.getRGB(x, y))
            }
        }
        return dst
    }
}
