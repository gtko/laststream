package app.laststream.core.faces

import app.laststream.core.RealAppGraph
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.download
import app.laststream.core.data.ByteSink
import app.laststream.core.data.DesktopFaceRuntime
import app.laststream.core.data.FaceAnalyzer
import app.laststream.core.data.FaceInstaller
import app.laststream.core.data.FaceModels
import app.laststream.core.data.RealFaceRepository
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FaceMatching
import app.laststream.core.model.faces.FacePixels
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.Pixels
import app.laststream.core.settings.InMemorySettings
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.runBlocking
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Reconnaissance de bout en bout avec les vrais modèles (YuNet et SFace de Hugging Face) et le vrai ONNX Runtime : saute
 * proprement (sans échec, message dans le journal) si Hugging Face n'est pas joignable : la même chaîne est couverte sur faux moteur
 * par RealFaceRepositoryTest et RealFaceContractTest. Les modèles restent dans le dossier temporaire d'une exécution à l'autre.
 */
class FaceOrtIntegrationTest {
    private val dir = File(System.getProperty("java.io.tmpdir"), "laststream-faces-it")
    private val runtime = DesktopFaceRuntime(dir, null)
    private val api = RealAppGraph(defaultHttpEngine(), InMemorySettings(), "https://invalid.test").api

    /** Modèles installés et photo de groupe ; null (test sauté, message dans le journal) si Hugging Face est injoignable. */
    private fun ready(): Pixels? {
        val photo = runBlocking {
            runCatching {
                FaceInstaller(api, runtime).ensure()
                val sink = ByteSink(8 * 1024 * 1024)
                api.download(SELFIE, emptyMap(), 0, onHead = { s, _, _ -> check(s == 200) }) { b, n -> sink.add(b, n) }
                runtime.decode(sink.bytes(), 1920)
            }.getOrNull()
        }
        if (photo == null) println("Hugging Face injoignable : test d'intégration de la reconnaissance sauté")
        return photo
    }

    @Test
    fun visagesEtEmpreintesAvecLesVraisModeles() = runBlocking {
        val frame = ready() ?: return@runBlocking
        val nets = runtime.open(runtime.files.pathOf(FaceModels.DETECTOR.name), runtime.files.pathOf(FaceModels.RECOGNIZER.name))
        val analyzer = FaceAnalyzer(nets)
        val found = analyzer.facesIn(frame)
        assertTrue(found.size >= 8, "visages de la photo de groupe : ${found.size}")
        found.forEach { f ->
            assertEquals(128, f.print.size)
            assertTrue(kotlin.math.abs(FaceVectors.dot(f.print, f.print) - 1f) < 1e-3f)
            assertTrue(f.box.x >= -20 && f.box.right <= frame.width + 20)
        }
        // Le même visage recadré et réduit : très proche ; deux visages différents : nettement plus loin.
        val face = found.maxBy { it.box.area }
        val crop = FacePixels.cropBox(frame, FaceGeometry.padded(face.box, 0.8f, frame.width, frame.height))
        val again = analyzer.photoPrint(FacePixels.resize(crop, crop.width * 3 / 4, crop.height * 3 / 4))!!
        val same = FaceVectors.distance(face.print, again)
        val others = found.filter { it !== face }.map { FaceVectors.distance(face.print, it.print) }.sorted()
        assertTrue(same < 0.3f, "même visage : $same")
        assertTrue(others[others.size / 2] > FaceMatching.MAX_DISTANCE, "visages différents : $others")
        nets.close()
    }

    @Test
    fun leCastingEstReconnuSurLImage() = runBlocking {
        val frame = ready() ?: return@runBlocking
        val analyzer = FaceAnalyzer(runtime.open(runtime.files.pathOf(FaceModels.DETECTOR.name), runtime.files.pathOf(FaceModels.RECOGNIZER.name)))
        val faces = analyzer.facesIn(frame).sortedByDescending { it.box.area }.take(3)
        // Portraits des « acteurs » : leurs visages recadrés dans l'image, servis comme des photos TMDB.
        val photos = faces.mapIndexed { i, f ->
            "https://image.tmdb.org/t/p/w500/$i.jpg" to png(FacePixels.cropBox(frame, FaceGeometry.padded(f.box, 0.6f, frame.width, frame.height)))
        }.toMap()
        val engine = MockEngine { req -> photos[req.url.toString()]?.let { respond(it, HttpStatusCode.OK) } ?: respond("", HttpStatusCode.NotFound) }
        val repo = RealFaceRepository(RealAppGraph(engine, InMemorySettings(), "https://invalid.test").api, runtime, { null })
        val cast = faces.indices.map { CastFace("$it", "Acteur $it", "", "https://image.tmdb.org/t/p/w185/$it.jpg") }
        val a = repo.identify(png(frame), FaceTitle("movie", "1", cast = cast))
        val named = a.matches.filter { it.person != null && !it.likely }
        assertTrue(named.size >= 2, "acteurs reconnus : ${a.matches.map { it.person?.id to it.distance }}")
        named.forEach { m -> assertTrue(faces[m.person!!.id.toInt()].box.let { FaceGeometry.iou(it, m.box) > 0.4f }) }
    }

    private fun png(p: Pixels): ByteArray {
        val img = BufferedImage(p.width, p.height, BufferedImage.TYPE_INT_RGB)
        img.setRGB(0, 0, p.width, p.height, p.argb, 0, p.width)
        return ByteArrayOutputStream().also { ImageIO.write(img, "png", it) }.toByteArray()
    }

    private companion object {
        const val SELFIE = "https://huggingface.co/opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/example_outputs/largest_selfie.jpg"
    }
}
