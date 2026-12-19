package app.laststream.player

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Bureau : yt-dlp trouvé dans le PATH, options mpv des aperçus. */
class TrailerVideoDesktopTest {
    private val sep = java.io.File.separator

    @Test
    fun `yt-dlp cherché dans chaque dossier du PATH, dans l'ordre`() {
        val present = setOf("/opt/b${sep}yt-dlp", "/opt/c${sep}youtube-dl")
        assertEquals("/opt/b${sep}yt-dlp", YtDlp.find("/opt/a:/opt/b/:/opt/c", ':') { it in present })
        assertEquals("/opt/c${sep}youtube-dl", YtDlp.find("/opt/a::/opt/c", ':') { it in present })
        assertNull(YtDlp.find(null, ':') { true })
        assertNull(YtDlp.find("/x", ':') { false })
    }

    @Test
    fun `aperçu direct - muet et en boucle`() {
        val (url, opts) = ambientMpv(AmbientSource.Direct("https://cdn/t.mp4"))
        assertEquals("https://cdn/t.mp4", url)
        assertEquals(mapOf("mute" to "yes", "loop-file" to "inf"), opts)
        assertEquals("no", ambientMpv(AmbientSource.Direct("u", loop = false)).second["loop-file"])
        assertTrue(ambientSupported(AmbientSource.Direct("u")))
    }

    @Test
    fun `aperçu YouTube - page lue par mpv, extrait borné`() {
        val (url, opts) = ambientMpv(AmbientSource.YouTube("k", startSec = 20, endSec = 50, loop = false))
        assertEquals("https://www.youtube.com/watch?v=k", url)
        assertEquals("50", opts["end"])
        assertEquals("no", opts["loop-file"])
        assertEquals(trailerEngineReadsYoutube(), ambientSupported(AmbientSource.YouTube("k")))
        assertEquals(trailerEngineReadsYoutube(), YtDlp.options(480).isNotEmpty())
    }
}
