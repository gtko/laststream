package app.laststream.ui.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AppUpdate
import app.laststream.core.model.AppUpdateState
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AppUpdates
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.LsToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.ScreenGraph
import kotlinx.coroutines.flow.MutableStateFlow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Mise à jour intégrée : annonce à l'ouverture, ligne des réglages. */
@OptIn(ExperimentalTestApi::class)
class AppUpdateUiTest {
    private val update = AppUpdate("2", "2.1.0", "https://x", "0", 10)

    private inner class FakeUpdates(private val found: Boolean) : AppUpdates {
        override val state = MutableStateFlow<AppUpdateState>(AppUpdateState.None)
        var installs = 0
        override suspend fun check() { if (found && state.value == AppUpdateState.None) state.value = AppUpdateState.Available(update) }
        override suspend fun install() { installs++ }
    }

    private fun graph(u: AppUpdates): AppGraph = object : AppGraph by ScreenGraph(null) {
        override val updates = u
    }

    @Test
    fun nouvelleVersionAnnonceeUneFoisEtInstalleeDUnAppui() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        mainClock.autoAdvance = false
        val updates = FakeUpdates(found = true)
        val toast = LsToastState()
        setContent {
            LsTheme(LsDevice.Tv) {
                CompositionLocalProvider(LocalAppGraph provides graph(updates)) {
                    AppUpdateHost(toast)
                    Box { LsToastHost(toast) }
                }
            }
        }
        mainClock.advanceTimeBy(9_000)
        waitForIdle()
        mainClock.advanceTimeBy(500)
        assertTrue(onAllNodes(hasText("Version 2.1.0 disponible", substring = true)).fetchSemanticsNodes().isNotEmpty())
        onAllNodesWithText("Mettre à jour").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        waitForIdle()
        assertEquals(1, updates.installs)
        updates.state.value = AppUpdateState.Failed(update)
        waitForIdle()
        mainClock.advanceTimeBy(1_000)
        assertTrue(onAllNodes(hasText("Mise à jour impossible", substring = true)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun ligneDesReglagesSelonLEtat() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        val updates = FakeUpdates(found = false)
        setContent {
            LsTheme(LsDevice.Desktop) { CompositionLocalProvider(LocalAppGraph provides graph(updates)) { Column { AppUpdateRow() } } }
        }
        fun shown(text: String) = onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
        assertFalse(shown("Mise à jour"))
        updates.state.value = AppUpdateState.Available(update)
        waitForIdle()
        assertTrue(shown("La version 2.1.0 est prête"))
        onAllNodesWithText("Mettre à jour").onFirst().performClick()
        waitForIdle()
        assertEquals(1, updates.installs)
        updates.state.value = AppUpdateState.Downloading(update, 42)
        waitForIdle()
        assertTrue(shown("42 %"))
        updates.state.value = AppUpdateState.Installing(update)
        waitForIdle()
        assertTrue(shown("Suis les étapes"))
        updates.state.value = AppUpdateState.Failed(update)
        waitForIdle()
        assertTrue(shown("Réessayer"))
    }
}
