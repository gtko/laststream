package app.laststream.ui.screens.library

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import kotlin.test.Test

/** La bibliothèque se rend sur un onglet donné (graphe démo hors ligne) et chaque onglet agit sur sa liste. */
@OptIn(ExperimentalTestApi::class)
class LibraryScreenTest {
    private val matrix = TitleSummary("603", MediaType.Movie, "Matrix")

    private fun render(tab: LibraryTab, graph: DemoGraph, check: androidx.compose.ui.test.ComposeUiTest.() -> Unit) {
        Strings.current = Strings.fr
        runDesktopComposeUiTest(1280, 720) {
            setContent {
                LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL) {
                    CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides FakeNavigator()) { LibraryScreen(tab) }
                }
            }
            waitForIdle()
            check()
        }
    }

    @Test
    fun ongletVideAfficheSonEtatVide() = render(LibraryTab.Watched, DemoGraph()) {
        onNodeWithText("Aucun titre vu pour l'instant").assertIsDisplayed()
    }

    @Test
    fun retraitDeAVoirPlusTard() {
        val graph = DemoGraph()
        runBlocking { graph.watched.setWatchLater(matrix, inList = true) }
        render(LibraryTab.WatchLater, graph) {
            onNodeWithText("Matrix").assertIsDisplayed()
            onNodeWithText("Retirer").performClick()
            waitForIdle()
            onNodeWithText("Aucun titre à voir plus tard").assertIsDisplayed()
        }
    }

    @Test
    fun demasquage() {
        val graph = DemoGraph()
        runBlocking { graph.watched.setHidden(matrix, hidden = true) }
        render(LibraryTab.Hidden, graph) {
            onNodeWithText("Démasquer").performClick()
            waitForIdle()
            onNodeWithText("Aucun titre masqué").assertIsDisplayed()
        }
    }
}
