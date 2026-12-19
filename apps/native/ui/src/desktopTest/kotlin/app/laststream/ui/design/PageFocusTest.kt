package app.laststream.ui.design

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.semantics.SemanticsActions
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Retour à l'élément quitté (rail → page) et filet de page qui entre dans la page à la flèche. */
@OptIn(ExperimentalTestApi::class)
class PageFocusTest {
    private fun focusedLabel(nodes: List<androidx.compose.ui.semantics.SemanticsNode>): String? =
        nodes.firstOrNull()?.config?.getOrElseNullable(SemanticsActions.OnClick) { null }?.label

    private fun androidx.compose.ui.test.ComposeUiTest.focused(): String? = focusedLabel(onAllNodes(isFocused()).fetchSemanticsNodes())

    @Test
    fun leRailRendLaMainALElementQuitte() = runDesktopComposeUiTest(800, 600) {
        val rail = FocusRequester()
        val two = FocusRequester()
        var shown by mutableStateOf(true)
        setContent {
            LsTheme(LsDevice.Tv) {
                Column {
                    CompositionLocalProvider(LocalInRail provides true) { LsButton("Rail", {}, focusRequester = rail) }
                    LsButton("Un", {})
                    if (shown) LsButton("Deux", {}, focusRequester = two)
                }
            }
        }
        waitForIdle()
        runOnIdle { two.requestFocus() }
        waitForIdle()
        runOnIdle { rail.requestFocus() }
        waitForIdle()
        assertEquals("Rail", focused(), "une entrée du rail ne compte pas")
        runOnIdle { assertTrue(PageFocus.restore()) }
        waitForIdle()
        assertEquals("Deux", focused(), "retour sur l'élément quitté")
        // L'élément quitté a disparu : rien à rendre.
        runOnIdle { rail.requestFocus() }
        shown = false
        waitForIdle()
        runOnIdle { assertFalse(PageFocus.restore()) }
    }

    @Test
    fun filetDePageFocaliseEntreALaFleche() = runDesktopComposeUiTest(800, 600) {
        val page = FocusRequester()
        setContent {
            LsTheme(LsDevice.Tv) {
                Column(Modifier.focusRequester(page).enterOnArrow().focusTarget()) {
                    LsButton("Un", {})
                    LsButton("Deux", {})
                }
            }
        }
        waitForIdle()
        runOnIdle { page.requestFocus() }
        waitForIdle()
        assertEquals(0, onAllNodes(isFocused()).fetchSemanticsNodes().size, "le filet a le focus, aucun bouton")
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        waitForIdle()
        assertEquals("Un", focused(), "la flèche entre dans la page")
    }
}
