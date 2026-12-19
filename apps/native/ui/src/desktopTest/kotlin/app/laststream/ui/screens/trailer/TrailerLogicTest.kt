package app.laststream.ui.screens.trailer

import androidx.compose.ui.unit.dp
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.MediaType
import app.laststream.core.model.Trailer
import app.laststream.core.model.TrailerDevice
import app.laststream.core.model.TrailerRoute
import app.laststream.player.AmbientSource
import app.laststream.player.AmbientStatus
import app.laststream.ui.screens.detail.FicheVideo
import app.laststream.ui.screens.detail.FicheVideoRules
import app.laststream.ui.screens.home.TvPeekRules
import app.laststream.ui.screens.home.TvPeekState
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Bandes-annonces (bouton de la fiche), aperçu en fond de la fiche et aperçu TV : logique sans rendu. */
class TrailerLogicTest {
    private class FakeOpener(override val device: TrailerDevice, private val ok: Boolean = true) : TrailerOpener {
        val opened = mutableListOf<List<ExternalTarget>>()
        override fun open(targets: List<ExternalTarget>): Boolean {
            opened += targets
            return ok
        }
    }

    @AfterTest
    fun reset() = TrailerHealth.reset()

    private val yt = Trailer("k1")
    private val yt2 = Trailer("k2")
    private val direct = Trailer("k3", directUrl = "https://cdn/t.mp4")

    @Test
    fun `fichier direct - lecteur de l'app, puis la même vidéo sur YouTube s'il est illisible`() {
        val opener = FakeOpener(TrailerDevice.Tv)
        var unavailable = 0
        val p = TrailerPlayback(listOf(direct), null, opener, readsYoutube = { false }) { unavailable++ }
        assertTrue(p.available)
        p.play()
        assertEquals("https://cdn/t.mp4", p.playing?.url)
        p.failed()
        assertNull(p.playing)
        assertEquals("https://www.youtube.com/watch?v=k3", opener.opened.single().first().uri)
        assertEquals(0, unavailable)
    }

    @Test
    fun `YouTube sans lecteur capable - app YouTube officielle`() {
        val opener = FakeOpener(TrailerDevice.Phone)
        val p = TrailerPlayback(listOf(yt), null, opener, readsYoutube = { false }) {}
        p.play()
        assertNull(p.playing)
        assertEquals(ExternalTarget("vnd.youtube:k1", "com.google.android.youtube"), opener.opened.single().first())
    }

    @Test
    fun `bureau avec yt-dlp - lecteur de l'app, repli sur la candidate suivante`() {
        val opener = FakeOpener(TrailerDevice.Desktop)
        val p = TrailerPlayback(listOf(yt, yt2), null, opener, readsYoutube = { true }) {}
        p.play()
        assertEquals(TrailerRoute.Native("https://www.youtube.com/watch?v=k1", yt), p.playing)
        p.failed()
        assertEquals("https://www.youtube.com/watch?v=k2", p.playing?.url)
        assertTrue("k1" in TrailerHealth.failed())
        p.close()
        assertNull(p.playing)
        p.failed() // rien en cours : sans effet
        assertNull(p.playing)
    }

    @Test
    fun `bureau - yt-dlp arrivé après l'ouverture de la fiche, pris au clic suivant`() {
        val opener = FakeOpener(TrailerDevice.Desktop)
        var ready = false
        val p = TrailerPlayback(listOf(yt), null, opener, readsYoutube = { ready }) {}
        p.play()
        assertNull(p.playing)
        assertEquals(1, opener.opened.size)
        ready = true
        p.play()
        assertEquals("https://www.youtube.com/watch?v=k1", p.playing?.url)
    }

    @Test
    fun `rien ne s'ouvre - indisponible`() {
        var unavailable = 0
        TrailerPlayback(listOf(yt), null, FakeOpener(TrailerDevice.Tv, ok = false), { false }) { unavailable++ }.play()
        val none = TrailerPlayback(emptyList(), null, FakeOpener(TrailerDevice.Tv), { false }) { unavailable++ }
        assertFalse(none.available)
        none.play()
        assertEquals(2, unavailable)
    }

    @Test
    fun `navigateur du bureau - commande du système en repli`() {
        val ran = mutableListOf<List<String>>()
        val linux = DesktopTrailerOpener({ throw UnsupportedOperationException() }, "Linux", { ran += it })
        assertTrue(linux.open(listOf(ExternalTarget("vnd.youtube:k"), ExternalTarget("https://www.youtube.com/watch?v=k"))))
        assertEquals(listOf("xdg-open", "https://www.youtube.com/watch?v=k"), ran.single())
        assertEquals("rundll32", DesktopTrailerOpener({}, "Windows 11").command("u").first())
        assertEquals(listOf("open", "u"), DesktopTrailerOpener({}, "Mac OS X").command("u"))
        assertEquals(TrailerDevice.Desktop, linux.device)
        val browsed = mutableListOf<String>()
        assertTrue(DesktopTrailerOpener({ browsed += it }, "Linux", { error("pas de repli") }).open(listOf(ExternalTarget("https://x"))))
        assertEquals(listOf("https://x"), browsed)
        assertFalse(DesktopTrailerOpener({ error("non") }, "Linux", { error("non") }).open(listOf(ExternalTarget("https://x"))))
        assertFalse(linux.open(listOf(ExternalTarget("vnd.youtube:k"))))
    }

    @Test
    fun `aperçu de la fiche - réglages, mode économie, TV automatique`() {
        assertTrue(FicheVideoRules.enabled(ambient = true, lite = false, tvAutoLite = false, reducedMotion = false))
        assertFalse(FicheVideoRules.enabled(ambient = false, lite = false, tvAutoLite = false, reducedMotion = false))
        assertFalse(FicheVideoRules.enabled(ambient = true, lite = true, tvAutoLite = false, reducedMotion = false))
        assertTrue(FicheVideoRules.enabled(ambient = true, lite = true, tvAutoLite = true, reducedMotion = false))
        assertFalse(FicheVideoRules.enabled(ambient = true, lite = false, tvAutoLite = false, reducedMotion = true))
        assertTrue(FicheVideoRules.autoPlay("", kid = false))
        assertFalse(FicheVideoRules.autoPlay("", kid = true))
        assertTrue(FicheVideoRules.autoPlay("1", kid = true))
        assertEquals(AmbientSource.Direct("https://cdn/t.mp4", loop = false), FicheVideoRules.source(direct, loop = false))
        assertEquals(AmbientSource.YouTube("k1"), FicheVideoRules.source(yt, loop = true))
        assertTrue(FicheVideoRules.inView(0, 900f))
        assertFalse(FicheVideoRules.inView(720, 900f))
    }

    @Test
    fun `aperçu de la fiche - apparition, repli, enchaînement annulé par une interaction`() {
        val v = FicheVideo(listOf(yt, yt2), autoPlay = true)
        var handoff = 0
        v.onStatus(AmbientStatus.Loading) { handoff++ }
        assertFalse(v.visible)
        v.onStatus(AmbientStatus.Playing) { handoff++ }
        assertTrue(v.visible)
        v.onStatus(AmbientStatus.Failed) { handoff++ }
        assertEquals(yt2, v.current)
        assertFalse(v.visible)
        v.onStatus(AmbientStatus.Ended) { handoff++ }
        assertEquals(1, handoff)
        v.quietNow(true)
        assertTrue(v.quiet)
        v.stir()
        assertFalse(v.quiet)
        assertFalse(v.cancelled)
        v.interact()
        assertTrue(v.cancelled)
        val gen = v.generation
        v.onStatus(AmbientStatus.Ended) { handoff++ }
        assertEquals(1, handoff)
        assertEquals(gen + 1, v.generation)
        v.onStatus(AmbientStatus.Failed) {}
        assertNull(v.current)
    }

    @Test
    fun `aperçu TV - scène au-dessus de la rangée, ouverte seulement s'il y a la place`() {
        assertEquals(300.dp, TvPeekRules.stageHeight(352.dp))
        assertNull(TvPeekRules.stageHeight(200.dp))
        assertTrue(TvPeekRules.videoOn(peekVideo = true, ambient = true, reducedMotion = false))
        assertFalse(TvPeekRules.videoOn(peekVideo = false, ambient = true, reducedMotion = false))
        val s = TvPeekState()
        val t = TitleSummary("1", MediaType.Movie, "A")
        val u = TitleSummary("2", MediaType.Movie, "B")
        var top = 900.dp
        s.focus(t) { top }
        assertEquals(t, s.pending?.title)
        s.blur(u)
        assertEquals(t, s.pending?.title)
        s.blur(t)
        assertNull(s.pending)
        s.focus(t) { top }
        // La rangée a défilé entre le focus et l'ouverture : la scène se cale sur la position actuelle.
        top = 500.dp
        s.open(s.pending)
        assertEquals(t to 448.dp, s.shown)
        s.focus(u) { 100.dp }
        s.open(s.pending)
        assertNull(s.shown)
        s.open(null)
        assertNull(s.shown)
        s.close()
        assertNull(s.pending)
    }
}
