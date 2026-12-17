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
    fun detecteurBureauSurVisageSynthetiqueDroitEtRetourne() = runTest {
        val detector = createFaceDetector()
        val uprightImg = syntheticFaceImage(upsideDown = false)
        val uprightFrame = FrameEncoder.encodeImage(uprightImg, maxWidth = 640)
        val uprightFaces = detector.detect(uprightFrame)
        assertEquals(1, uprightFaces.size, "visage droit attendu : $uprightFaces")
        val f = uprightFaces.first()
        assertFalse(f.upsideDown, "le visage droit doit être détecté à 0°")
        assertTrue(f.x in 0.2f..0.45f && f.y in 0.1f..0.35f, "cadre inattendu : $f")
        assertTrue(f.w > 0.15f && f.h > 0.25f)

        val flippedImg = syntheticFaceImage(upsideDown = true)
        val flippedFrame = FrameEncoder.encodeImage(flippedImg, maxWidth = 640)
        val flippedFaces = detector.detect(flippedFrame)
        assertEquals(1, flippedFaces.size, "visage retourné attendu : $flippedFaces")
        assertTrue(flippedFaces.first().upsideDown, "la tête à l'envers doit être marquée upsideDown=true")
    }

    @Test
    fun detecteurCinemaPenombreDeuxVisagesEtRejetMurBeige() = runTest {
        val detector = createFaceDetector()

        // 1. Scène sombre cinéma (visage peu éclairé, Y ~ 45..70)
        val darkScene = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val gd = darkScene.createGraphics()
        gd.color = Color(8, 12, 18)
        gd.fillRect(0, 0, 320, 180)
        gd.color = Color(98, 70, 56)
        gd.fillOval(115, 28, 90, 120)
        gd.color = Color(32, 22, 18)
        gd.fillOval(132, 62, 18, 12)
        gd.fillOval(170, 62, 18, 12)
        gd.color = Color(48, 34, 28)
        gd.fillOval(148, 114, 24, 9)
        gd.dispose()
        val darkFaces = detector.detect(FrameEncoder.encodeImage(darkScene))
        assertEquals(1, darkFaces.size, "visage en pénombre cinéma attendu : $darkFaces")

        // 2. Deux visages côte à côte
        val twoImg = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val g2 = twoImg.createGraphics()
        g2.color = Color(16, 20, 28)
        g2.fillRect(0, 0, 320, 180)
        drawFace(g2, 42, 32, 82, 110)
        drawFace(g2, 192, 34, 82, 110)
        g2.dispose()
        val twoFaces = detector.detect(FrameEncoder.encodeImage(twoImg))
        assertEquals(2, twoFaces.size, "deux visages attendus : $twoFaces")
        assertTrue(twoFaces[0].x < twoFaces[1].x)

        // 3. Visage + cou/buste (composante très haute découpée sur la tête)
        val tallImg = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val gt = tallImg.createGraphics()
        gt.color = Color(14, 18, 26)
        gt.fillRect(0, 0, 320, 180)
        gt.color = Color(218, 166, 134)
        gt.fillRect(136, 98, 48, 76)
        drawFace(gt, 124, 16, 72, 92)
        gt.dispose()
        val tallFaces = detector.detect(FrameEncoder.encodeImage(tallImg))
        assertEquals(1, tallFaces.size, "tête découpée du buste attendue : $tallFaces")

        // 4. Mur beige uniforme (aucune structure faciale : doit être rejeté !)
        val wall = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val gw = wall.createGraphics()
        gw.color = Color(20, 24, 30)
        gw.fillRect(0, 0, 320, 180)
        gw.color = Color(214, 174, 142)
        gw.fillRect(90, 20, 110, 140)
        gw.dispose()
        val wallFaces = detector.detect(FrameEncoder.encodeImage(wall))
        assertTrue(wallFaces.isEmpty(), "un mur beige uniforme ne doit pas être pris pour un visage : $wallFaces")

        // 5. Mur bois/beige texturé (forte variance mais aucune bande d'yeux : doit être rejeté !)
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
        assertTrue(texturedFaces.isEmpty(), "un mur texturé sans yeux ne doit pas être pris pour un visage : $texturedFaces")
    }

    @Test
    fun detecteurBureauSansVisageEtTamponVide() = runTest {
        val detector = createFaceDetector()
        val dark = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val darkFrame = FrameEncoder.encodeImage(dark)
        assertTrue(detector.detect(darkFrame).isEmpty())
        assertTrue(detector.detect(VideoFrame(0, 0, ByteArray(0))).isEmpty())
    }

    private fun drawFace(g: java.awt.Graphics2D, x: Int, y: Int, w: Int, h: Int) {
        g.color = Color(224, 172, 138)
        g.fillOval(x, y, w, h)
        g.color = Color(68, 48, 38)
        g.fillOval(x + (w * 0.20).toInt(), y + (h * 0.28).toInt(), (w * 0.20).toInt(), (h * 0.11).toInt())
        g.fillOval(x + (w * 0.60).toInt(), y + (h * 0.28).toInt(), (w * 0.20).toInt(), (h * 0.11).toInt())
        g.color = Color(138, 86, 74)
        g.fillOval(x + (w * 0.35).toInt(), y + (h * 0.72).toInt(), (w * 0.30).toInt(), (h * 0.08).toInt())
    }

    /** Image synthétique 320×180 avec fond sombre et ovale couleur peau + bande yeux sombre (en haut ou en bas). */
    private fun syntheticFaceImage(upsideDown: Boolean): BufferedImage {
        val img = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val g = img.createGraphics()
        g.color = Color(18, 22, 32)
        g.fillRect(0, 0, 320, 180)
        // Ovale couleur peau centré (x=115..205, y=30..150)
        g.color = Color(224, 172, 138)
        g.fillOval(115, 30, 90, 120)
        // Yeux plus sombres (bande 28 %..42 % en droit, ou 58 %..72 % à l'envers)
        g.color = Color(68, 48, 38)
        val eyeY = if (upsideDown) 104 else 64
        g.fillOval(132, eyeY, 18, 12)
        g.fillOval(170, eyeY, 18, 12)
        g.dispose()
        return img
    }
}
