package app.laststream.core.faces

import app.laststream.core.RealAppGraph
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.download
import app.laststream.core.data.ByteSink
import app.laststream.core.data.CharRecognizer
import app.laststream.core.data.DesktopFaceRuntime
import app.laststream.core.data.FaceInstaller
import app.laststream.core.data.FaceModels
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.CharImage
import app.laststream.core.model.faces.CharModel
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FacePixels
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.Pixels
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.runBlocking
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Personnages de bout en bout avec les vrais modèles du web (DINOv2-small int8 et le détecteur de têtes, Hugging Face) et
 * le vrai ONNX Runtime : saute proprement (message dans le journal) si Hugging Face n'est pas joignable ; la même chaîne
 * est couverte sur faux moteur par CharRecognitionTest. Les modèles restent dans le dossier temporaire.
 */
class CharOrtIntegrationTest {
    private val dir = File(System.getProperty("java.io.tmpdir"), "laststream-faces-it")
    private val runtime = DesktopFaceRuntime(dir, null)
    private val api = RealAppGraph(defaultHttpEngine(), InMemorySettings(), "https://invalid.test").api

    private fun ready(): Pixels? {
        val photo = runBlocking {
            runCatching {
                FaceInstaller(api, runtime, FaceModels.CHAR_MODELS).ensure()
                val sink = ByteSink(8 * 1024 * 1024)
                api.download(GROUP, emptyMap(), 0, onHead = { s, _, _ -> check(s == 200) }) { b, n -> sink.add(b, n) }
                runtime.decode(sink.bytes(), 1920)
            }.getOrNull()
        }
        if (photo == null) println("Hugging Face injoignable : test d'intégration des personnages sauté")
        return photo
    }

    @Test
    fun tetesEtPersonnagesAvecLesVraisModeles() = runBlocking {
        val frame = ready() ?: return@runBlocking
        val nets = runtime.openChars(runtime.files.pathOf(FaceModels.CHAR_EMBEDDER.name), runtime.files.pathOf(FaceModels.CHAR_HEADS.name))
        val (sq, scale) = CharModel.square(frame)
        val out = nets.heads(CharModel.rgbPlanes(sq, false))
        val heads = CharModel.parseHeads(out.values, out.dims[2], scale)
        assertTrue(heads.size >= 3, "têtes de la photo de groupe : ${heads.size}")
        val emb = nets.embed(CharModel.rgbPlanes(CharModel.embedInput(frame, heads[0].box), true))
        assertEquals(CharModel.HIDDEN, emb.dims[2])
        val v = CharModel.pooled(emb.values, emb.dims[1])
        assertTrue(kotlin.math.abs(FaceVectors.dot(v, v) - 1f) < 1e-3f)

        // « Personnages » : chaque tête recadrée sert d'image de référence ; l'image entière doit les retrouver.
        val picked = heads.take(3)
        val images = picked.mapIndexed { i, h -> "ref$i" to FacePixels.cropBox(frame, FaceGeometry.padded(h.box, 0.3f, frame.width, frame.height)) }.toMap()
        val refs = picked.indices.map { i -> CharRef("$i:P$i", CastFace("$i", "P$i", charKey = "$i:P$i"), listOf(CharImage("ref$i", true))) }
        val recognizer = CharRecognizer({ nets }, { images[it] }, { System.currentTimeMillis() })
        val res = recognizer.identify(frame, refs, emptyList(), warmCold = true)
        val named = res.matches.filter { it.person != null }
        assertTrue(named.size >= 2, "personnages reconnus : ${res.matches.map { it.person?.id to it.distance }}")
        named.forEach { m -> assertTrue(FaceGeometry.iou(picked[m.person!!.id.toInt()].box, m.box) > 0.4f) }
        nets.close()
    }

    private companion object {
        const val GROUP = "https://huggingface.co/opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/example_outputs/largest_selfie.jpg"
    }
}
