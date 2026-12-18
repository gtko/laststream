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

    @Test
    fun rejectsAmbiguousFaceSharingAverageCastBaseline() {
        // Simule 4 visages partageant une forte composante moyenne commune (histogrammes positifs),
        // et une requête neutre qui ne correspond clairement à aucun acteur : aucune fausse attribution.
        fun vec(peakIdx: Int, peakVal: Float): FloatArray {
            val v = FloatArray(16) { 0.25f }
            if (peakIdx >= 0) v[peakIdx] += peakVal
            var norm = 0f
            for (x in v) norm += x * x
            val inv = 1f / kotlin.math.sqrt(norm)
            for (i in v.indices) v[i] *= inv
            return v
        }
        val refs = listOf(
            CastPortraitRef("1", "Oscar Isaac", "Leto", "u1") to vec(0, 0.35f),
            CastPortraitRef("2", "Timothée Chalamet", "Paul", "u2") to vec(1, 0.35f),
            CastPortraitRef("3", "Rebecca Ferguson", "Jessica", "u3") to vec(2, 0.35f),
            CastPortraitRef("4", "Stephen McKinley Henderson", "Thufir", "u4") to vec(3, 0.35f),
        )
        val unknownFace = vec(10, 0.35f)
        val matches = LocalFaceRecognizer.matchFaces(listOf(unknownFace), refs)
        assertTrue(matches.isEmpty(), "Un visage ambigu ne doit pas recevoir un mauvais nom d'acteur")

        val clearPaul = vec(1, 0.32f)
        val clearMatches = LocalFaceRecognizer.matchFaces(listOf(clearPaul), refs)
        assertEquals(1, clearMatches.size)
        assertEquals("2", clearMatches.first().castId)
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
