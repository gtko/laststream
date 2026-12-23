package app.laststream.core.faces

import app.laststream.core.Fixtures
import app.laststream.core.RealAppGraph
import app.laststream.core.data.FaceInstaller
import app.laststream.core.data.NativeArchive
import app.laststream.core.data.NativeEntry
import app.laststream.core.data.RemoteZip
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Premier usage : modèles et fichiers natifs téléchargés, vérifiés, repris, tirés de l'archive par morceaux. */
class FaceInstallerTest {
    private val web = FaceWeb()
    private val api = RealAppGraph(web.engine, InMemorySettings(mapOf("laststream.uiLang" to "fr")), Fixtures.BASE).api
    private val models = TEST_MODELS.map { it.first }

    private fun serveModels() = TEST_MODELS.forEach { (f, b) -> web.files[f.url] = b }

    private fun native(name: String, size: Int, seed: Int): Pair<NativeEntry, ByteArray> {
        val bytes = ByteArray(size) { (it * seed + 3).toByte() }
        return NativeEntry("ai/onnxruntime/native/test/$name", name, bytes.size.toLong(), bytes.size.toLong(), fakeSha(bytes)) to bytes
    }

    @Test
    fun lesModelesSontTelechargesVerifiesPuisGardes() = runTest {
        serveModels()
        val rt = FakeRuntime()
        val inst = FaceInstaller(api, rt, models)
        assertFalse(inst.installed())
        var last = 0L to 0L
        inst.ensure { d, t -> last = d to t }
        assertTrue(inst.installed())
        TEST_MODELS.forEach { (f, b) -> assertContentEquals(b, rt.files.files[f.name]) }
        assertEquals(last.second, last.first)
        assertEquals(models.sumOf { it.bytes }, last.second)
        val before = web.hits.values.sum()
        inst.ensure()
        assertEquals(before, web.hits.values.sum(), "rien à retélécharger")
        assertTrue(FaceInstaller(api, rt, models).installed(), "vérifié par empreinte au redémarrage")
    }

    @Test
    fun unModeleAbimeEstEfface() = runTest {
        TEST_MODELS.forEach { (f, b) -> web.files[f.url] = b.copyOf().also { it[10] = (it[10] + 1).toByte() } }
        val rt = FakeRuntime()
        val e = assertFailsWith<IllegalStateException> { FaceInstaller(api, rt, models).ensure() }
        assertTrue(e.message!!.startsWith("model_corrupt"))
        assertTrue(rt.files.files.isEmpty())
    }

    @Test
    fun unTelechargementInterrompuReprend() = runTest {
        serveModels()
        val rt = FakeRuntime()
        val (f, b) = TEST_MODELS.first()
        rt.files.append(f.name + ".part", b, 300)
        // Un fichier partiel trop long est recommencé.
        val (g, c) = TEST_MODELS.last()
        rt.files.append(g.name + ".part", c + c, c.size * 2)
        FaceInstaller(api, rt, models).ensure()
        assertContentEquals(b, rt.files.files[f.name])
        assertContentEquals(c, rt.files.files[g.name])
        assertTrue("bytes=300-" in web.ranges)
    }

    @Test
    fun leServeurQuiRenvoieToutLeFichierRecommence() = runTest {
        serveModels()
        web.ignoreRange = true
        val rt = FakeRuntime()
        val (f, b) = TEST_MODELS.first()
        rt.files.append(f.name + ".part", b, 300)
        FaceInstaller(api, rt, models).ensure()
        assertContentEquals(b, rt.files.files[f.name])
    }

    @Test
    fun lesFichiersNatifsSontTiresDeLArchive() = runTest {
        serveModels()
        val (a, ab) = native("libonnxruntime.so", 5000, 7)
        val (j, jb) = native("libonnxruntime4j_jni.so", 800, 11)
        val url = "https://repo1.maven.org/maven2/test.jar"
        web.files[url] = zip(listOf("META-INF/MANIFEST.MF" to ByteArray(40), a.entry to ab, j.entry to jb))
        val rt = FakeRuntime(NativeArchive(url, listOf(a, j)))
        val inst = FaceInstaller(api, rt, models)
        inst.ensure()
        assertContentEquals(ab, rt.files.files[a.name])
        assertContentEquals(jb, rt.files.files[j.name])
        assertEquals("bytes=-${RemoteZip.TAIL}", web.ranges.first())
        assertTrue(inst.installed())
        val before = web.hits[url]
        inst.ensure()
        assertEquals(before, web.hits[url])
    }

    @Test
    fun repertoireLointainLuAPart() = runTest {
        serveModels()
        val (a, ab) = native("libonnxruntime.so", 90_000, 13)
        val url = "https://repo1.maven.org/maven2/big.jar"
        web.files[url] = zip(listOf(a.entry to ab, "filler.bin" to ByteArray(10)), comment = 65_500)
        val rt = FakeRuntime(NativeArchive(url, listOf(a)))
        FaceInstaller(api, rt, models).ensure()
        assertContentEquals(ab, rt.files.files[a.name])
        assertTrue(web.ranges.size >= 4, "fin, répertoire, en-tête, données : ${web.ranges}")
    }

    @Test
    fun archiveRefusee() = runTest {
        serveModels()
        val (a, ab) = native("libonnxruntime.so", 500, 5)
        val url = "https://repo1.maven.org/maven2/norange.jar"
        web.files[url] = zip(listOf(a.entry to ab))
        web.ignoreRange = true
        val e = assertFailsWith<IllegalStateException> { FaceInstaller(api, FakeRuntime(NativeArchive(url, listOf(a))), models).ensure() }
        assertEquals("ort_range_200", e.message)
        web.ignoreRange = false
        web.files[url] = zip(listOf("autre" to ab))
        val missing = assertFailsWith<IllegalStateException> { FaceInstaller(api, FakeRuntime(NativeArchive(url, listOf(a))), models).ensure() }
        assertTrue(missing.message!!.startsWith("ort_entry"))
        web.files[url] = ByteArray(100)
        assertFailsWith<IllegalStateException> { FaceInstaller(api, FakeRuntime(NativeArchive(url, listOf(a))), models).ensure() }
    }
}
