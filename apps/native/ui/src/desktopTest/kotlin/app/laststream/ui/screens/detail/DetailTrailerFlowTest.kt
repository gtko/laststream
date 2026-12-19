package app.laststream.ui.screens.detail

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TrailerText
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.MediaType
import app.laststream.core.model.TrailerDevice
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.trailer.LocalTrailerEngineFactory
import app.laststream.ui.screens.trailer.LocalTrailerOpener
import app.laststream.ui.screens.trailer.LocalTrailerReadsYoutube
import app.laststream.ui.screens.trailer.TrailerHealth
import app.laststream.ui.screens.trailer.TrailerOpener
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private class RecordingOpener(private val ok: Boolean) : TrailerOpener {
    override val device = TrailerDevice.Desktop
    val opened = mutableListOf<List<ExternalTarget>>()
    override fun open(targets: List<ExternalTarget>): Boolean { opened += targets; return ok }
}

/** Bouton « Bande-annonce » de la fiche : lecteur de l'app pour un fichier direct, sinon YouTube officiel, sinon message. */
@OptIn(ExperimentalTestApi::class)
class DetailTrailerFlowTest {
    private fun ComposeUiTest.until(label: String, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < 6000) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String) = onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.show(id: String, engine: FakePlayerEngine, opener: TrailerOpener, readsYoutube: Boolean = false) {
        TrailerHealth.reset()
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides DemoGraph(), LocalNavigator provides FakeNavigator(),
                    LocalTrailerEngineFactory provides { engine }, LocalTrailerOpener provides opener,
                    LocalTrailerReadsYoutube provides { readsYoutube },
                ) { DetailScreen(MediaType.Movie, id) }
            }
        }
        until("bouton Bande-annonce") { hasText(Strings.current.trailer) }
        onAllNodesWithText(Strings.current.trailer).onFirst().performClick()
    }

    @Test
    fun fichierDirectLuDansLeLecteurPuisFerme() = runDesktopComposeUiTest(1280, 800) {
        val engine = FakePlayerEngine()
        val opener = RecordingOpener(ok = true)
        show("10378", engine, opener)
        until("lecteur ouvert") { hasText(TrailerText.current.title("Big Buck Bunny")) }
        until("fichier chargé") { engine.loads.isNotEmpty() }
        assertEquals("https://download.blender.org/peach/trailer/trailer_480p.mov", engine.loads.first().first)
        assertTrue(opener.opened.isEmpty())
        onAllNodesWithContentDescription(TrailerText.current.close).onFirst().performClick()
        until("lecteur fermé") { !hasText(TrailerText.current.title("Big Buck Bunny")) }
    }

    @Test
    fun sansFichierDirectOuvreYoutube() = runDesktopComposeUiTest(1280, 800) {
        val opener = RecordingOpener(ok = true)
        show("457", FakePlayerEngine(), opener)
        until("YouTube ouvert") { opener.opened.isNotEmpty() }
        assertEquals("https://www.youtube.com/watch?v=TLkA0RELQ1g", opener.opened.first().last().uri)
    }

    @Test
    fun youtubeLuParLeLecteurQuandIlSaitLeFaire() = runDesktopComposeUiTest(1280, 800) {
        val engine = FakePlayerEngine()
        val opener = RecordingOpener(ok = true)
        show("457", engine, opener, readsYoutube = true)
        until("fichier chargé") { engine.loads.isNotEmpty() }
        assertTrue("TLkA0RELQ1g" in engine.loads.first().first)
        assertTrue(opener.opened.isEmpty())
    }

    @Test
    fun aucuneVoiePrevientLUtilisateur() = runDesktopComposeUiTest(1280, 800) {
        show("457", FakePlayerEngine(), RecordingOpener(ok = false))
        until("message indisponible") { hasText(TrailerText.current.unavailable) }
    }
}
