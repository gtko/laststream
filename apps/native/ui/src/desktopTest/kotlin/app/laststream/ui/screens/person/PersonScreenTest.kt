package app.laststream.ui.screens.person

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.CaptureGraph
import kotlin.test.Test

/** La fiche personne (placeholder : identifiant et Retour) s'affiche dans le shell. */
@OptIn(ExperimentalTestApi::class)
class PersonScreenTest {
    @Test
    fun laFichePersonneAfficheSonIdentifiant() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        setContent { App(Platform.AndroidTv, CaptureGraph(null), tvWidth = LsTvWidth.SMALL, initialRoute = Route.Person(287)) }
        waitForIdle()
        onNodeWithText("Personne 287").fetchSemanticsNode()
    }
}
