package app.laststream.player

import kotlinx.coroutines.runBlocking
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO
import kotlin.math.sqrt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LocalFaceRecognizerTest {

    @Test
    fun identifiesMatchingCastMemberViaEmbedder() = runBlocking {
        val bytes = javaClass.getResourceAsStream("/face-fixture.jpg")!!.use { it.readBytes() }
        val img = ImageIO.read(bytes.inputStream())
        val faces = PicoFaceDetector.detect(img)
        assertTrue(faces.isNotEmpty(), "face-fixture.jpg doit contenir un visage détecté")

        val darkened = adjustBrightness(img, 0.55f)
        val distractor = syntheticPattern(185, 240)
        // L'embedder stub renvoie une empreinte constante pour les visages naturels (img/darkened) et orthogonale pour distractor.
        val fakeEmbedder: (BufferedImage, DetectedRegion) -> FloatArray = { image, _ ->
            if (image.width == 185) unitVec(1) else unitVec(0)
        }
        val recognizer = LocalFaceRecognizer(
            fetchBytes = { url ->
                when (url) {
                    "https://img/actor1.jpg" -> encodeJpeg(img)
                    "https://img/actor2.jpg" -> encodeJpeg(distractor)
                    else -> null
                }
            },
            embedder = fakeEmbedder,
        )
        val cast = listOf(
            CastPortraitRef("10", "Oscar Isaac", "Leto Atreides", "https://img/actor1.jpg"),
            CastPortraitRef("20", "Rebecca Ferguson", "Lady Jessica", "https://img/actor2.jpg"),
        )
        val matches = recognizer.identify(VideoFrame(img.width, img.height, encodeJpeg(darkened)), faces, cast)
        assertEquals(1, matches.size)
        assertEquals("10", matches.first().castId)
        assertEquals("Oscar Isaac", matches.first().name)
    }

    @Test
    fun oneToOneAssignmentPreventsDuplicateActorOnTwoFaces() {
        val a = unitVec(0)
        val b = unitVec(1)
        val refs = listOf(
            CastPortraitRef("1", "Acteur A", "Rôle A", "u1") to a,
            CastPortraitRef("2", "Acteur B", "Rôle B", "u2") to b,
        )
        val matches = LocalFaceRecognizer.matchFaces(listOf(a, a), refs)
        assertEquals(1, matches.size)
        assertEquals("1", matches.first().castId)
    }

    @Test
    fun rejectsLowSimilarityOrAmbiguousFaceInsteadOfWrongActor() {
        val refs = listOf(
            CastPortraitRef("1", "Oscar Isaac", "Leto", "u1") to unitVec(0),
            CastPortraitRef("2", "Rebecca Ferguson", "Jessica", "u2") to unitVec(1),
            CastPortraitRef("3", "Timothée Chalamet", "Paul", "u3") to unitVec(2),
        )
        // Visage inconnu (orthogonal à tous les acteurs) -> ne doit pas être attribué.
        assertTrue(LocalFaceRecognizer.matchFaces(listOf(unitVec(5)), refs).isEmpty())

        // Visage à mi-chemin entre deux acteurs (marge < MIN_MARGIN) -> ambigu, ne doit pas être attribué.
        val ambiguous = FloatArray(16).apply { this[0] = 0.45f; this[1] = 0.44f; this[5] = 0.77f }
        normalize(ambiguous)
        assertTrue(LocalFaceRecognizer.matchFaces(listOf(ambiguous), refs).isEmpty())
    }

    @Test
    fun sfaceBgrPlanarPreprocesses112x112Tensor() {
        val img = BufferedImage(200, 200, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until 200) {
            for (x in 0 until 200) {
                img.setRGB(x, y, Color(10, 20, 30).rgb)
            }
        }
        val planar = SfaceOnnxEngine.toBgrPlanar(img, DetectedRegion(0.2f, 0.2f, 0.6f, 0.6f, false, 1f), mirror = false)
        assertEquals(3 * 112 * 112, planar.size)
        assertEquals(30f, planar[0])
        assertEquals(20f, planar[112 * 112])
        assertEquals(10f, planar[2 * 112 * 112])

        val flipped = SfaceOnnxEngine.toBgrPlanar(img, DetectedRegion(0.2f, 0.2f, 0.6f, 0.6f, upsideDown = true, 1f), mirror = true)
        assertEquals(3 * 112 * 112, flipped.size)

        val v = floatArrayOf(3f, 4f)
        SfaceOnnxEngine.l2Normalize(v)
        assertEquals(0.6f, v[0], 0.001f)
        assertEquals(0.8f, v[1], 0.001f)
        val zero = floatArrayOf(0f, 0f)
        SfaceOnnxEngine.l2Normalize(zero)
        assertEquals(0f, zero[0])
        SfaceOnnxEngine.closeQuietly(null)
        SfaceOnnxEngine.closeQuietly(AutoCloseable { error("close-fail") })
        assertTrue(SfaceOnnxEngine.cacheDirectory().exists())
    }

    @Test
    fun sfaceEnsureFileFollowsRedirectsCachesAndCleansErrors() {
        val server = com.sun.net.httpserver.HttpServer.create(java.net.InetSocketAddress("127.0.0.1", 0), 0)
        val payload = ByteArray(2048) { (it % 251).toByte() }
        server.createContext("/redirect") { ex ->
            ex.responseHeaders.add("Location", "/file")
            ex.sendResponseHeaders(302, -1)
            ex.close()
        }
        server.createContext("/file") { ex ->
            ex.sendResponseHeaders(200, payload.size.toLong())
            ex.responseBody.use { it.write(payload) }
        }
        server.createContext("/missing") { ex ->
            ex.sendResponseHeaders(404, -1)
            ex.close()
        }
        server.start()
        val tmpDir = java.nio.file.Files.createTempDirectory("sface-test").toFile()
        try {
            val port = server.address.port
            val target = java.io.File(tmpDir, "model.bin")
            val downloaded = SfaceOnnxEngine.ensureFile(target, "http://127.0.0.1:$port/redirect")
            assertEquals(target, downloaded)
            assertEquals(payload.size.toLong(), target.length())

            // Déjà en cache : renvoie le fichier sans retélécharger.
            val cached = SfaceOnnxEngine.ensureFile(target, "http://127.0.0.1:$port/missing")
            assertEquals(target, cached)

            // Échec HTTP : renvoie null et nettoie le fichier .part.
            val bad = java.io.File(tmpDir, "bad.bin")
            assertEquals(null, SfaceOnnxEngine.ensureFile(bad, "http://127.0.0.1:$port/missing"))
            assertTrue(!java.io.File(tmpDir, "bad.bin.part").exists())
        } finally {
            server.stop(0)
            tmpDir.deleteRecursively()
        }
    }

    private fun unitVec(index: Int): FloatArray = FloatArray(16) { if (it == index) 1f else 0f }

    private fun normalize(v: FloatArray) {
        var norm = 0f
        for (x in v) norm += x * x
        val inv = 1f / sqrt(norm)
        for (i in v.indices) v[i] *= inv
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
