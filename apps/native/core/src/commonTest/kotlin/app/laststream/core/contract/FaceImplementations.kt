package app.laststream.core.contract

import app.laststream.core.Fixtures
import app.laststream.core.RealAppGraph
import app.laststream.core.data.RealFaceRepository
import app.laststream.core.demo.DemoFaceRepository
import app.laststream.core.faces.FaceWeb
import app.laststream.core.faces.FakeRuntime
import app.laststream.core.faces.TEST_MODELS
import app.laststream.core.faces.encode
import app.laststream.core.faces.scene
import app.laststream.core.repo.FaceRepository
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.Dispatchers

/** Image en pause des tests : premier rôle (teinte 0) à gauche, deuxième (teinte 4) à droite, petits visages sur fond gris. */
val FACE_FRAME: ByteArray = encode(scene(1280, 720, intArrayOf(380, 170, 60, 0), intArrayOf(800, 210, 60, 4)))

/** Réel sur faux moteur : modèles de test sur le faux internet, portraits TMDB de teintes 0, 4 et 8. */
fun realFaces(web: FaceWeb = FaceWeb(), runtime: FakeRuntime = FakeRuntime()): RealFaceRepository {
    TEST_MODELS.forEach { (f, bytes) -> web.files[f.url] = bytes }
    listOf("k" to 0, "c" to 4, "h" to 8).forEach { (n, h) -> web.files["https://image.tmdb.org/t/p/w500/$n.jpg"] = encode(scene(300, 400, intArrayOf(75, 100, 150, h))) }
    val graph = RealAppGraph(web.engine, InMemorySettings(mapOf("laststream.uiLang" to "fr")), Fixtures.BASE)
    return RealFaceRepository(graph.api, runtime, { null }, Dispatchers.Default, warmGapMs = 0, models = TEST_MODELS.map { it.first })
}

class DemoFaceContractTest : FaceRepositoryContract() {
    override fun repo(): FaceRepository = DemoFaceRepository()
    override val frame = ByteArray(0)
}

class RealFaceContractTest : FaceRepositoryContract() {
    override fun repo(): FaceRepository = realFaces()
    override val frame = FACE_FRAME
}
