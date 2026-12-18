package app.laststream.player

import kotlinx.coroutines.runBlocking
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LocalFaceRecognizerTest {

    @Test
    fun identifiesSameFaceUnderLightingChange() = runBlocking {
        val bytes = javaClass.getResourceAsStream("/face-fixture.jpg")!!.use { it.readBytes() }
        val img = ImageIO.read(bytes.inputStream())
        val faces = PicoFaceDetector.detect(img)
        assertTrue(faces.isNotEmpty(), "face-fixture.jpg doit contenir un visage détecté")

        // Crée une variante assombrie du même portrait (simule un plan cinéma) et un faux portrait distinct.
        val darkened = adjustBrightness(img, 0.55f)
        val distractor = syntheticPattern(185, 240)
        val recognizer = LocalFaceRecognizer { url ->
            when (url) {
                "https://img/actor1.jpg" -> encodeJpeg(img)
                "https://img/actor2.jpg" -> encodeJpeg(distractor)
                else -> null
            }
        }
        val cast = listOf(
            CastPortraitRef("10", "Oscar Isaac", "Leto Atreides", "https://img/actor1.jpg"),
            CastPortraitRef("20", "Autre Acteur", "Garde", "https://img/actor2.jpg"),
        )
        val matches = recognizer.identify(VideoFrame(img.width, img.height, encodeJpeg(darkened)), faces, cast)
        assertEquals(1, matches.size)
        assertEquals("10", matches.first().castId)
        assertEquals("Oscar Isaac", matches.first().name)
        assertTrue(matches.first().likeness >= 62)
    }

    @Test
    fun oneToOneAssignmentPreventsDuplicateActorOnTwoFaces() {
        val a = FloatArray(16) { if (it == 0) 1f else 0f }
        val b = FloatArray(16) { if (it == 1) 1f else 0f }
        val refs = listOf(
            CastPortraitRef("1", "Acteur A", "Rôle A", "u1") to a,
            CastPortraitRef("2", "Acteur B", "Rôle B", "u2") to b,
        )
        val matches = LocalFaceRecognizer.matchFaces(listOf(a, a), refs)
        assertEquals(1, matches.size)
        assertEquals("1", matches.first().castId)
    }

    private fun adjustBrightness(src: BufferedImage, factor: Float): BufferedImage {
        val out = BufferedImage(src.width, src.height, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until src.height) {
            for (x in 0 until src.width) {
                val c = Color(src.getRGB(x, y))
                out.setRGB(
                    x,
                    y,
                    Color(
                        (c.red * factor).toInt().coerceIn(0, 255),
                        (c.green * factor).toInt().coerceIn(0, 255),
                        (c.blue * factor).toInt().coerceIn(0, 255),
                    ).rgb,
                )
            }
        }
        return out
    }

    private fun syntheticPattern(w: Int, h: Int): BufferedImage {
        val out = BufferedImage(w, h, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until h) {
            for (x in 0 until w) {
                val v = if (((x / 8) + (y / 8)) % 2 == 0) 220 else 30
                out.setRGB(x, y, Color(v, v, v).rgb)
            }
        }
        return out
    }

    private fun encodeJpeg(img: BufferedImage): ByteArray =
        ByteArrayOutputStream().also { ImageIO.write(img, "jpg", it) }.toByteArray()
}
