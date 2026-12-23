package app.laststream.core.faces

import app.laststream.core.data.FaceModels
import app.laststream.core.data.RemoteZip
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Fichiers à télécharger : adresses figées, version d'ONNX Runtime assortie aux classes embarquées, plateformes. */
class FaceModelsTest {
    @Test
    fun laVersionEstCelleDuCatalogueGradle() {
        val root = File(System.getProperty("laststream.repo.root") ?: "../../..")
        val toml = File(root, "apps/native/gradle/libs.versions.toml").readText()
        val v = Regex("""(?m)^onnxruntime\s*=\s*"([^"]+)"""").find(toml)?.groupValues?.get(1)
        assertEquals(FaceModels.ORT_VERSION, v)
    }

    @Test
    fun modelesDeHuggingFaceAvecEmpreinte() {
        FaceModels.MODELS.forEach { m ->
            assertTrue(m.url.startsWith("https://huggingface.co/opencv/") && m.url.endsWith(m.name), m.url)
            assertTrue(Regex("^[0-9a-f]{64}$").matches(m.sha256))
            assertTrue(m.bytes > 100_000)
        }
        assertTrue(FaceModels.downloadBytes(null) < 11_000_000, "modèles seuls : environ 10 Mo")
    }

    @Test
    fun plateformesDuBureau() {
        assertEquals("linux-x64", FaceModels.desktopPlatform("Linux", "amd64"))
        assertEquals("linux-aarch64", FaceModels.desktopPlatform("Linux", "aarch64"))
        assertEquals("win-x64", FaceModels.desktopPlatform("Windows 11", "amd64"))
        assertEquals("osx-aarch64", FaceModels.desktopPlatform("Mac OS X", "aarch64"))
        assertNull(FaceModels.desktopPlatform("Mac OS X", "x86_64"), "ONNX Runtime 1.32 n'a plus de macOS Intel")
        assertNull(FaceModels.desktopPlatform("Linux", "riscv64"))
        assertNull(FaceModels.desktopPlatform("SunOS", "amd64"))
        listOf("linux-x64", "linux-aarch64", "win-x64", "osx-aarch64").forEach { p ->
            val a = FaceModels.desktopArchive(p)!!
            assertTrue(a.url.endsWith("onnxruntime-${FaceModels.ORT_VERSION}.jar"))
            assertTrue(a.entries.all { it.entry.startsWith("ai/onnxruntime/native/$p/") && it.packed in 1..it.bytes })
            assertTrue(FaceModels.downloadBytes(a) > FaceModels.downloadBytes(null))
        }
        assertNull(FaceModels.desktopArchive("solaris"))
    }

    @Test
    fun abiAndroid() {
        assertEquals("arm64-v8a", FaceModels.androidAbi("/data/app/x/lib/arm64"))
        assertEquals("armeabi-v7a", FaceModels.androidAbi("/data/app/x/lib/arm/"))
        assertNull(FaceModels.androidAbi("/data/app/x/lib/x86_64"))
        assertEquals(1, FaceModels.androidArchive("arm64-v8a")!!.entries.size)
        assertTrue(FaceModels.androidArchive("armeabi-v7a")!!.url.endsWith(".aar"))
        assertNull(FaceModels.androidArchive("x86"))
    }

    @Test
    fun lectureDuZip() {
        val z = zip(listOf("a.txt" to "bonjour".encodeToByteArray(), "b/c.bin" to ByteArray(3)))
        val (at, len) = RemoteZip.directory(z)!!
        val entries = RemoteZip.entries(z.copyOfRange(at.toInt(), (at + len).toInt()))
        assertEquals(listOf("a.txt", "b/c.bin"), entries.map { it.name })
        assertEquals(0, entries[0].method)
        val off = entries[1].localOffset.toInt()
        val data = off + RemoteZip.dataOffset(z.copyOfRange(off, off + RemoteZip.LOCAL_HEADER))!!
        assertEquals(3, z.size - data - (z.size - at.toInt()))
        assertNull(RemoteZip.directory(ByteArray(40)))
        assertNull(RemoteZip.dataOffset(ByteArray(10)))
        assertNull(RemoteZip.dataOffset(ByteArray(30)))
        assertEquals(1234L, RemoteZip.totalOf("bytes 0-9/1234"))
        assertNull(RemoteZip.totalOf(null))
        assertNull(RemoteZip.totalOf("bytes 0-9/*"))
        assertTrue(RemoteZip.entries(ByteArray(10)).isEmpty())
    }
}
