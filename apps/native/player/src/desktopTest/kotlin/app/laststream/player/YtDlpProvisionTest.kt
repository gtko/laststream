package app.laststream.player

import kotlinx.coroutines.test.runTest
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Bureau : récupération de yt-dlp (fichier de la publication, somme vérifiée, rafraîchissement). */
class YtDlpProvisionTest {
    private val bin = "binaire yt-dlp".encodeToByteArray()
    private val sums = "0123  yt-dlp_macos\n${YtDlpProvision.sha256(bin)}  yt-dlp_linux\n"

    private fun tmp(): File = Files.createTempDirectory("ytdlp").toFile()

    @Test
    fun `fichier publié selon le système`() {
        assertEquals("yt-dlp.exe", YtDlpProvision.assetFor("Windows 11", "amd64"))
        assertEquals("yt-dlp_macos", YtDlpProvision.assetFor("Mac OS X", "aarch64"))
        assertEquals("yt-dlp_linux", YtDlpProvision.assetFor("Linux", "amd64"))
        assertEquals("yt-dlp_linux_aarch64", YtDlpProvision.assetFor("Linux", "aarch64"))
        assertNull(YtDlpProvision.assetFor("FreeBSD", "amd64"))
    }

    @Test
    fun `dossier d'outils propre à chaque système`() {
        assertEquals(File("C:/L/Laststream/tools"), YtDlpProvision.toolsDir("Windows 10", "C:/L", null, "/h"))
        assertEquals(File("/h/AppData/Local/Laststream/tools"), YtDlpProvision.toolsDir("Windows 10", null, null, "/h"))
        assertEquals(File("/h/Library/Caches/Laststream/tools"), YtDlpProvision.toolsDir("Mac OS X", null, null, "/h"))
        assertEquals(File("/x/laststream/tools"), YtDlpProvision.toolsDir("Linux", null, "/x", "/h"))
        assertEquals(File("/h/.cache/laststream/tools"), YtDlpProvision.toolsDir("Linux", null, " ", "/h"))
    }

    @Test
    fun `somme lue dans SHA2-256SUMS`() {
        val h = "a".repeat(64)
        assertEquals(h, YtDlpProvision.checksum("$h  yt-dlp.exe\n${"b".repeat(64)}  yt-dlp", "yt-dlp.exe"))
        assertEquals(h, YtDlpProvision.checksum("$h *yt-dlp.exe", "yt-dlp.exe"))
        assertNull(YtDlpProvision.checksum("$h  yt-dlp", "yt-dlp.exe"))
        assertNull(YtDlpProvision.checksum("abc  yt-dlp.exe", "yt-dlp.exe"))
        assertTrue(YtDlpProvision.stale(0, YtDlpProvision.MAX_AGE_MS + 1))
        assertFalse(YtDlpProvision.stale(0, YtDlpProvision.MAX_AGE_MS))
    }

    @Test
    fun `téléchargé une fois, somme vérifiée, exécutable`() = runTest {
        val dir = tmp()
        val asked = mutableListOf<String>()
        val p = YtDlpProvision(dir, "yt-dlp_linux", { url -> asked += url; if (url.endsWith("SUMS")) sums.encodeToByteArray() else bin }, { 1000L })
        assertTrue(p.possible)
        assertNull(p.ready())
        val path = assertNotNull(p.ensure())
        assertEquals(File(dir, "yt-dlp").absolutePath, path)
        assertTrue(bin.contentEquals(File(path).readBytes()))
        assertTrue(File(path).canExecute())
        assertEquals(listOf(YtDlpProvision.RELEASE + "SHA2-256SUMS", YtDlpProvision.RELEASE + "yt-dlp_linux"), asked)
        // Déjà là et récent : rien de plus.
        assertEquals(path, p.ensure())
        assertEquals(2, asked.size)
        assertEquals(path, p.ready())
    }

    @Test
    fun `somme fausse ou réseau absent - rien d'installé`() = runTest {
        val bad = YtDlpProvision(tmp(), "yt-dlp_linux", { url -> if (url.endsWith("SUMS")) sums.encodeToByteArray() else "autre".encodeToByteArray() })
        assertNull(bad.ensure())
        assertNull(bad.ready())
        assertNull(YtDlpProvision(tmp(), "yt-dlp_linux", { null }).ensure())
        assertNull(YtDlpProvision(tmp(), "yt-dlp_linux", { error("hors ligne") }).ensure())
        assertNull(YtDlpProvision(tmp(), "yt-dlp_macos", { sums.encodeToByteArray() }).ensure())
        val none = YtDlpProvision(null, "yt-dlp_linux", { bin })
        assertFalse(none.possible)
        assertNull(none.ensure())
    }

    @Test
    fun `vieille version rafraîchie, gardée si le rafraîchissement échoue`() = runTest {
        val dir = tmp()
        val old = File(dir, "yt-dlp.exe").apply { writeText("ancien"); setLastModified(0) }
        var online = false
        val winSums = "${YtDlpProvision.sha256(bin)}  yt-dlp.exe"
        val p = YtDlpProvision(dir, "yt-dlp.exe", { url -> if (!online) null else if (url.endsWith("SUMS")) winSums.encodeToByteArray() else bin }, { YtDlpProvision.MAX_AGE_MS * 2 })
        assertEquals(old.absolutePath, p.ensure())
        assertEquals("ancien", old.readText())
        online = true
        assertEquals(old.absolutePath, p.ensure())
        assertTrue(bin.contentEquals(old.readBytes()))
    }

    @Test
    fun `instance de l'app coupée pendant les tests`() = runTest {
        assertFalse(YtDlpProvision.app.possible)
        assertNull(YtDlpProvision.app.ensure())
    }
}
