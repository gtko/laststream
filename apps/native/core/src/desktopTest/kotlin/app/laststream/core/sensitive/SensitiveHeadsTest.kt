package app.laststream.core.sensitive

import app.laststream.core.RealAppGraph
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.data.DesktopFaceRuntime
import app.laststream.core.data.RealSensitiveScenes
import app.laststream.core.data.SensitiveHeads
import app.laststream.core.model.SensitiveCategory
import app.laststream.core.model.SensitiveScoring
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/** Scènes sensibles : mêmes têtes que le web, et vrai modèle chargé par le vrai ONNX Runtime. */
class SensitiveHeadsTest {
    @Test
    fun lesTetesSontCellesDuWeb() {
        val root = File(System.getProperty("laststream.repo.root") ?: "../../..")
        val web = Json.parseToJsonElement(File(root, "apps/web/src/sensitive/heads.json").readText()).jsonObject["heads"]!!.jsonObject
        assertEquals(web.keys, SensitiveHeads.ALL.keys.map { it.id }.toSet())
        SensitiveHeads.ALL.forEach { (c, head) ->
            val h = web[c.id]!!.jsonObject
            assertEquals(h["b"]!!.jsonPrimitive.double, head.bias)
            assertEquals(h["threshold"]!!.jsonPrimitive.double, head.threshold)
            assertEquals(h["w"]!!.jsonArray.map { it.jsonPrimitive.content.toFloat() }, head.weights.toList())
        }
    }

    /** Une image unie ne contient rien de sensible. Sauté (message au journal) si le modèle n'est pas joignable. */
    @Test
    fun leVraiModeleAnalyseUneImage() = runBlocking {
        val runtime = DesktopFaceRuntime(File(System.getProperty("java.io.tmpdir"), "laststream-faces-it"), null)
        val scenes = RealSensitiveScenes(RealAppGraph(defaultHttpEngine(), InMemorySettings(), "https://invalid.test").api, runtime)
        val ready = runCatching { scenes.prepare() }.onFailure { println("Modèle des scènes sensibles injoignable, test sauté : ${it.message}") }.isSuccess
        if (!ready) return@runBlocking
        val grey = IntArray(SensitiveScoring.SIZE * SensitiveScoring.SIZE) { 0xFF808080.toInt() }
        val t0 = System.nanoTime()
        assertEquals(emptySet(), scenes.flagged(grey, SensitiveCategory.entries.toSet()))
        println("Analyse d'une image : ${(System.nanoTime() - t0) / 1_000_000} ms")
        scenes.close()
    }
}
