package app.laststream.player

import app.laststream.player.mpv.FrameEncoder
import kotlinx.coroutines.test.runTest
import java.awt.Color
import java.awt.image.BufferedImage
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

        // Ne jamais agrandir une petite image
        val small = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val smallFrame = FrameEncoder.encodeImage(small, maxWidth = 640)
        assertEquals(320, smallFrame.width)
        assertEquals(180, smallFrame.height)
    }

    @Test
    fun encodageDepuisTamponRgbx() {
        val w = 80
        val h = 60
        val rgbx = ByteArray(w * h * 4) { i -> if (i % 4 == 0) 200.toByte() else 120.toByte() }
        val frame = FrameEncoder.encodeRgbx(rgbx, w, h)
        assertNotNull(frame)
        assertEquals(w, frame.width)
        assertEquals(h, frame.height)
        assertTrue(frame.jpeg.size > 100)
        assertNull(FrameEncoder.encodeRgbx(ByteArray(4), w, h))
        assertNull(FrameEncoder.encodeRgbx(rgbx, 0, h))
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
    fun detecteurBureauSansVisageEtTamponVide() = runTest {
        val detector = createFaceDetector()
        val dark = BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB)
        val darkFrame = FrameEncoder.encodeImage(dark)
        assertTrue(detector.detect(darkFrame).isEmpty())
        assertTrue(detector.detect(VideoFrame(0, 0, ByteArray(0))).isEmpty())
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
