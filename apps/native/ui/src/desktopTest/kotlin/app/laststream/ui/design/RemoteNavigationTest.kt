package app.laststream.ui.design

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Télécommande : la rangée garde la carte choisie ancrée à gauche ; l'interface passe en mode télécommande. */
@OptIn(ExperimentalTestApi::class)
class RemoteNavigationTest {
    @Test
    fun laRangeeAncreLaCarteChoisieAGauche() = runDesktopComposeUiTest(1280, 720) {
        val input = InputModeState(InputMode.Pointer)
        val state = LazyListState()
        setContent {
            LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                val first = remember { FocusRequester() }
                ContentRow((1..20).toList(), state = state, title = "Rangée") { i, n ->
                    PosterCard("Titre $n", null, {}, modifier = if (i == 0) Modifier.focusRequester(first) else Modifier)
                }
                LaunchedEffect(Unit) {
                    repeat(20) {
                        if (runCatching { first.requestFocus(androidx.compose.ui.focus.FocusDirection.Enter) }.getOrElse { false }) return@LaunchedEffect
                        kotlinx.coroutines.delay(30)
                    }
                }
            }
        }
        mainClock.advanceTimeBy(500)
        waitForIdle()
        repeat(5) {
            onRoot().performKeyInput { pressKey(Key.DirectionRight) }
            mainClock.advanceTimeBy(600)
        }
        waitForIdle()
        assertEquals(InputMode.Remote, input.mode, "une touche passe en mode télécommande")
        assertTrue(onAllNodes(isFocused()).fetchSemanticsNodes().isNotEmpty())
        assertEquals(5, state.firstVisibleItemIndex, "la 6e carte est ancrée au début de la rangée")
        assertTrue(state.firstVisibleItemScrollOffset < 4)
    }
}
