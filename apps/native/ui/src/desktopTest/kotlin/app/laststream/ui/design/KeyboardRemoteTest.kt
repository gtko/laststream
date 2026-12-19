package app.laststream.ui.design

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.toggleTvUi
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Touches de la télécommande au clavier : Retour arrière = Retour hors des champs, Ctrl+Alt+T, filet du focus. */
@OptIn(ExperimentalTestApi::class, androidx.compose.ui.InternalComposeUiApi::class)
class KeyboardRemoteTest {
    private fun down(k: Key, ctrl: Boolean = false, alt: Boolean = false, shift: Boolean = false) =
        KeyEvent(k, KeyEventType.KeyDown, isCtrlPressed = ctrl, isAltPressed = alt, isShiftPressed = shift)

    @Test
    fun retourArriereEstUnRetourHorsDesChamps() {
        assertTrue(down(Key.Escape).isBack())
        assertTrue(down(Key.Backspace).isBack())
        val field = Any()
        TextEditing.update(field, true)
        assertTrue(TextEditing.active)
        assertFalse(down(Key.Backspace).isBack(), "dans un champ, Retour arrière efface")
        assertTrue(down(Key.Escape).isBack())
        TextEditing.update(field, false)
        assertTrue(down(Key.Backspace).isBack())
    }

    @Test
    fun ctrlAltT() {
        assertTrue(down(Key.T, ctrl = true, alt = true).isTvToggle())
        assertFalse(down(Key.T, ctrl = true).isTvToggle())
        assertFalse(down(Key.T, ctrl = true, alt = true, shift = true).isTvToggle())
        assertFalse(KeyEvent(Key.T, KeyEventType.KeyUp, isCtrlPressed = true, isAltPressed = true).isTvToggle())
        val store = HashMap<String, String>()
        val prefs = AppPreferences(object : app.laststream.core.repo.Settings {
            override fun get(key: String) = store[key]
            override fun set(key: String, value: String?) { if (value == null) store.remove(key) else store[key] = value }
        })
        assertFalse(toggleTvUi(LsDevice.Phone, prefs, down(Key.T, ctrl = true, alt = true)), "téléphone : rien")
        assertFalse(toggleTvUi(LsDevice.Desktop, prefs, down(Key.A, ctrl = true, alt = true)))
        assertTrue(toggleTvUi(LsDevice.Desktop, prefs, down(Key.T, ctrl = true, alt = true)))
        assertTrue(prefs.tvUi)
        assertTrue(toggleTvUi(LsDevice.Desktop, prefs, down(Key.T, ctrl = true, alt = true)))
        assertFalse(prefs.tvUi)
    }

    /** Un champ marqué garde Retour arrière : la fenêtre (Retour intercepté) ne se ferme pas tant qu'il a le focus. */
    @Test
    fun champMarqueGardeRetourArriere() = runDesktopComposeUiTest(800, 600) {
        var backs = 0
        val focus = FocusRequester()
        setContent {
            LsTheme(LsDevice.Tv) {
                Column(Modifier.onBackKey { backs++ }) {
                    val state = rememberTextFieldState("abc")
                    BasicTextField(state, Modifier.focusRequester(focus).editsText())
                    LsButton("Ok", {})
                }
            }
        }
        waitForIdle()
        runOnIdle { focus.requestFocus() }
        waitForIdle()
        onRoot().performKeyInput { pressKey(Key.Backspace) }
        waitForIdle()
        assertEquals(0, backs, "Retour arrière efface dans le champ")
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        waitForIdle()
        onRoot().performKeyInput { pressKey(Key.Backspace) }
        waitForIdle()
        assertEquals(1, backs, "hors du champ, Retour arrière revient en arrière")
    }

    /** Focus perdu : la racine le reprend, la flèche suivante entre dans la page. */
    @Test
    fun focusPerduPuisFleche() = runDesktopComposeUiTest(800, 600) {
        var fm: androidx.compose.ui.focus.FocusManager? = null
        setContent {
            LsTheme(LsDevice.Tv) {
                fm = androidx.compose.ui.platform.LocalFocusManager.current
                Column { LsButton("Un", {}); LsButton("Deux", {}) }
            }
        }
        waitForIdle()
        runOnIdle { fm!!.clearFocus(true) }
        waitForIdle()
        mainClock.advanceTimeBy(100)
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        waitForIdle()
        assertEquals(1, onAllNodes(androidx.compose.ui.test.isFocused()).fetchSemanticsNodes().size)
    }
}
