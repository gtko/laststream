package app.laststream.core.contract

import app.laststream.core.Fixtures
import app.laststream.core.RealAppGraph
import app.laststream.core.data.FaceFile
import app.laststream.core.data.RealSensitiveScenes
import app.laststream.core.faces.FaceWeb
import app.laststream.core.faces.FakeRuntime
import app.laststream.core.faces.fakeSha
import app.laststream.core.model.SensitiveCategory
import app.laststream.core.model.SensitiveHead
import app.laststream.core.model.SensitiveScoring
import app.laststream.core.repo.NoSensitiveScenes
import app.laststream.core.repo.SensitiveScenes
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Contrat du masquage des scènes sensibles : ne jamais prétendre analyser sans modèle, ne signaler que ce qui est demandé. */
abstract class SensitiveScenesContract {
    abstract fun scenes(): SensitiveScenes

    /** Image unie de la couleur [rgb]. */
    protected fun plain(rgb: Int) = IntArray(SensitiveScoring.SIZE * SensitiveScoring.SIZE) { rgb }

    @Test
    fun seulesLesCategoriesDemandeesSortent() = runTest {
        val s = scenes()
        assertEquals(emptySet(), s.flagged(plain(0xFF0000), emptySet()))
        val wanted = setOf(SensitiveCategory.Blood)
        assertTrue(wanted.containsAll(s.flagged(plain(0xFF0000), wanted)))
    }

    @Test
    fun sansMoteurLaPreparationEchoue() = runTest {
        val s = scenes()
        if (s.supported) s.prepare() else assertFailsWith<UnsupportedOperationException> { s.prepare() }
        assertEquals(s.supported, s.downloadBytes > 0)
    }

    @Test
    fun fermerPuisReprendre() = runTest {
        val s = scenes()
        s.close()
        val before = s.flagged(plain(0xFF0000), SensitiveCategory.entries.toSet())
        s.close()
        s.close()
        assertEquals(before, s.flagged(plain(0xFF0000), SensitiveCategory.entries.toSet()))
    }
}

class NoSensitiveScenesTest : SensitiveScenesContract() {
    override fun scenes(): SensitiveScenes = NoSensitiveScenes
}

class RealSensitiveScenesTest : SensitiveScenesContract() {
    private val web = FaceWeb()
    private val raw = ByteArray(2_000) { (it * 5).toByte() }
    private val model = FaceFile("clip.onnx", "https://github.com/test/clip.onnx.gz", raw.size.toLong(), fakeSha(raw), gzipped = raw.size + 10L)
    private val runtime = FakeRuntime()

    init {
        web.files[model.url] = ByteArray(10) + raw
    }

    /** Le faux encodeur rend la couleur moyenne : la tête « sang » réagit au rouge. */
    private val heads = mapOf(
        SensitiveCategory.Blood to SensitiveHead(floatArrayOf(5f, -5f, -5f), 0.0, 0.9),
        SensitiveCategory.Monster to SensitiveHead(floatArrayOf(-5f, 5f, -5f), 0.0, 0.9),
    )

    override fun scenes(): SensitiveScenes {
        val api = RealAppGraph(web.engine, InMemorySettings(), Fixtures.BASE).api
        return RealSensitiveScenes(api, runtime, model, heads, Dispatchers.Default)
    }

    @Test
    fun leRougeEstDuSang() = runTest {
        val s = scenes()
        val all = SensitiveCategory.entries.toSet()
        assertEquals(setOf(SensitiveCategory.Blood), s.flagged(plain(0xFF0000), all))
        assertEquals(setOf(SensitiveCategory.Monster), s.flagged(plain(0x00FF00), all))
        assertEquals(emptySet(), s.flagged(plain(0x0000FF), all))
        assertEquals(1, runtime.images.size, "un seul chargement du modèle")
    }

    @Test
    fun leModeleEstTelechargeDecompresseEtLibere() = runTest {
        val s = scenes()
        var last = 0L to 0L
        s.prepare { d, t -> last = d to t }
        assertEquals(s.downloadBytes to s.downloadBytes, last)
        assertContentEquals(raw, runtime.files.files["clip.onnx"])
        assertFalse(runtime.images.single().closed)
        s.close()
        assertTrue(runtime.images.single().closed)
        s.prepare()
        assertEquals(1, web.hits[model.url], "rien à retélécharger")
    }

    @Test
    fun unModeleIntrouvableOuAbimeEchoue() = runTest {
        web.files[model.url] = ByteArray(10) + raw.copyOf().also { it[3] = 99 }
        assertFailsWith<IllegalStateException> { scenes().prepare() }
        assertTrue(runtime.files.files.isEmpty())
        web.files.remove(model.url)
        assertFailsWith<Exception> { scenes().prepare() }
        assertTrue(runtime.images.isEmpty())
    }
}
