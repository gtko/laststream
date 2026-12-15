package app.laststream.ui.screens.library

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.CaptureGraph
import kotlin.test.Test

/** La bibliothèque (placeholder : écran « Ma liste ») se rend dans le shell sur un onglet donné. */
@OptIn(ExperimentalTestApi::class)
class LibraryScreenTest {
    @Test
    fun laBibliothequeSeRendSurUnOnglet() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        setContent { App(Platform.AndroidTv, CaptureGraph(null), tvWidth = LsTvWidth.SMALL, initialRoute = Route.Library(LibraryTab.Hidden)) }
        waitForIdle()
    }
}
