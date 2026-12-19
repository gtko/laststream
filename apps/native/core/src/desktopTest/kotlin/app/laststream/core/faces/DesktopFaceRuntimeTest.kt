package app.laststream.core.faces

import app.laststream.core.data.DesktopFaceRuntime
import app.laststream.core.data.platformFaceRuntime
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.util.zip.Deflater
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Moteur du bureau : dossier du cache, empreintes, renommage, décompression, décodage des images. */
class DesktopFaceRuntimeTest {
    private val dir = Files.createTempDirectory("faces-rt").toFile()

    @Test
    fun dossierDuCache() {
        assertEquals(File("C:/Users/a/AppData/Local", "Laststream/Cache/faces").path, DesktopFaceRuntime.defaultDir("Windows 11", "C:/Users/a/AppData/Local", "C:/Users/a").path)
        assertEquals(File("/home/a/.laststream/cache/faces").path, DesktopFaceRuntime.defaultDir("Linux", null, "/home/a").path)
        assertEquals(File("/home/a/.laststream/cache/faces").path, DesktopFaceRuntime.defaultDir("Windows 11", "", "/home/a").path)
    }

    @Test
    fun moteurDeLaMachine() {
        assertNull(DesktopFaceRuntime.create(dir, "SunOS", "sparc"))
        // Le jar complet des tests contient les bibliothèques natives : rien à télécharger.
        assertNull(DesktopFaceRuntime.create(dir, "Linux", "amd64")!!.archive)
        assertNull(DesktopFaceRuntime.create(dir, "Mac OS X", "x86_64"), "pas d'ONNX Runtime pour macOS Intel")
        assertNotNull(platformFaceRuntime(null))
    }

    @Test
    fun fichiersDuDossier() {
        val rt = DesktopFaceRuntime(dir, null)
        assertNull(rt.sha256("absent"))
        rt.files.append("a.part", "abc".encodeToByteArray(), 3)
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", rt.sha256("a.part"))
        assertTrue(rt.rename("a.part", "a"))
        assertFalse(rt.rename("a.part", "b"))
        assertEquals(3L, rt.files.size("a"))
    }

    @Test
    fun decompressionDeflate() {
        val data = ByteArray(200_000) { (it % 251).toByte() }
        val packed = ByteArray(300_000)
        val d = Deflater(Deflater.DEFAULT_COMPRESSION, true).apply { setInput(data); finish() }
        val n = d.deflate(packed)
        val out = ByteArrayOutputStream()
        val inflate = DesktopFaceRuntime(dir, null).inflater()
        packed.copyOf(n).toList().chunked(1000).forEach { c -> inflate.push(c.toByteArray(), c.size) { b, m -> out.write(b, 0, m) } }
        inflate.end()
        assertContentEquals(data, out.toByteArray())
    }

    @Test
    fun decodageDesImages() {
        val rt = DesktopFaceRuntime(dir, null)
        val img = BufferedImage(400, 200, BufferedImage.TYPE_INT_ARGB).apply { setRGB(0, 0, 0xFF336699.toInt()) }
        val png = ByteArrayOutputStream().also { ImageIO.write(img, "png", it) }.toByteArray()
        val small = rt.decode(png, 100)!!
        assertEquals(100, small.width)
        assertEquals(50, small.height)
        val full = rt.decode(png, 1000)!!
        assertEquals(400, full.width)
        assertEquals(0xFF336699.toInt(), full[0, 0])
        assertNull(rt.decode(ByteArray(10), 100))
    }
}
