package app.laststream.player

import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.numericFloat
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Aperçu vidéo muet : cadre « cover » (fitPreview du web) et page du lecteur intégré. */
class TrailerVideoTest {
    @Test
    fun `propriété - la vidéo 16-9 couvre toujours la zone`() = runTest {
        checkAll(PROPS, Arb.numericFloat(1f, 4000f), Arb.numericFloat(1f, 4000f), Arb.boolean()) { w, h, center ->
            val (x, y, vw, vh) = AmbientFit.cover(w, h, center).toList()
            assertTrue(abs(vw / vh - 16f / 9f) < 0.01f, "format 16:9")
            assertTrue(x <= 0.01f && x + vw >= w - 0.01f, "largeur couverte")
            assertTrue(y <= 0.01f && y + vh >= h - 0.01f, "hauteur couverte")
            assertTrue(abs((x + vw / 2f) - w / 2f) < 0.5f, "centrée horizontalement")
            if (!center) assertTrue(abs(y + vh - h) < 0.5f, "ancrée en bas")
        }
    }

    @Test
    fun `zone vide - cadre vide`() = assertEquals(listOf(0f, 0f, 0f, 0f), AmbientFit.cover(0f, 10f, true).toList())

    @Test
    fun `page YouTube - paramètres de ambientSrc, domaine sans cookie, extrait`() {
        val html = AmbientHtml.page(AmbientSource.YouTube("ab'c", startSec = 20, endSec = 50, loop = false))
        assertTrue("youtube-nocookie.com" in html)
        assertTrue("videoId:'ab\\'c'" in html, html)
        assertTrue("mute:1" in html && "controls:0" in html && "loop:0" in html && "cc_load_policy:0" in html)
        assertTrue("start:20" in html && "end:50" in html)
        assertTrue("var p,m=false" in html)
        assertFalse("start:" in AmbientHtml.page(AmbientSource.YouTube("k")))
        assertTrue("var p,m=true" in AmbientHtml.page(AmbientSource.YouTube("k"), muted = false))
    }

    @Test
    fun `page vidéo directe - muette, en boucle, adresse protégée`() {
        val html = AmbientHtml.page(AmbientSource.Direct("https://cdn/t.mp4?a='<b>"))
        assertTrue(" muted " in html && " loop " in html)
        assertTrue("v.src='https://cdn/t.mp4?a=\\'\\x3cb>'" in html, html)
        val once = AmbientHtml.page(AmbientSource.Direct("u", loop = false), muted = false)
        assertFalse(" muted " in once || " loop " in once)
    }

    @Test
    fun `états remontés par la page`() {
        assertEquals(AmbientStatus.Playing, AmbientHtml.status("playing"))
        assertEquals(AmbientStatus.Ended, AmbientHtml.status("ended"))
        assertEquals(AmbientStatus.Failed, AmbientHtml.status("error"))
        assertNull(AmbientHtml.status("autre"))
    }
}
