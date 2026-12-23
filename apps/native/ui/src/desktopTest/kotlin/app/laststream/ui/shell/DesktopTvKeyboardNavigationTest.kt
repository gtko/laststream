package app.laststream.ui.shell

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.design.onBackKey
import app.laststream.ui.screens.player.KeyAction
import app.laststream.ui.screens.player.PlayerKeys
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.tv.LiveKey
import app.laststream.ui.screens.tv.liveKeyOf
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Mode « Interface TV » sur PC (`Platform.Desktop` + `prefs.tvUi = true`) : le clavier PC se comporte comme une
 * télécommande Android TV (flèches D-pad, Entrée / Espace, Échap / Retour arrière hors champ texte, PagePréc / PageSuiv).
 */
@OptIn(ExperimentalTestApi::class)
class DesktopTvKeyboardNavigationTest {

    private fun ComposeUiTest.settle(ms: Long = 600) {
        repeat((ms / 50).toInt()) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
        waitForIdle()
    }

    private fun ComposeUiTest.press(key: Key, times: Int = 1) = repeat(times) {
        onRoot().performKeyInput { pressKey(key) }
        settle(250)
    }

    private fun ComposeUiTest.focusedText(): String {
        val nodes = onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes()
        fun collect(n: SemanticsNode): List<String> =
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
                (n.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) +
                n.children.flatMap(::collect)
        return nodes.flatMap(::collect).joinToString(" | ")
    }

    private fun ComposeUiTest.moveUntil(key: Key, text: String, step: String, max: Int = 16) {
        repeat(max) {
            if (focusedText().contains(text, ignoreCase = true)) return
            press(key)
        }
        fail("$step : focus attendu sur « $text », trouvé « ${focusedText()} »")
    }

    private fun ComposeUiTest.waitText(text: String, step: String, present: Boolean = true) {
        repeat(40) {
            if (onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty() == present) return
            settle(100)
        }
        fail("$step : « $text » ${if (present) "absent" else "toujours affiché"}")
    }

    @Test
    fun modeTvSurPcNavigationClavierComplete() = runDesktopComposeUiTest(1280, 720) {
        mainClock.autoAdvance = false
        Strings.current = Strings.fr
        val graph = DemoGraph().also { g ->
            runBlocking {
                g.auth.signIn("", "")
                g.auth.openProfile("p1")
            }
            g.settings.set(AppPreferences.TV_UI, "1")
        }
        setContent { App(Platform.Desktop, graph, tvWidth = LsTvWidth.SMALL) }
        settle(1500)

        // 1. Accueil en mode TV sur Desktop : focus initial sur « Lecture » du hero.
        waitText("Big Buck Bunny", "accueil")
        assertTrue(focusedText().contains("Lecture", ignoreCase = true), "focus initial attendu sur Lecture, trouvé : ${focusedText()}")

        // 2. Flèche gauche ouvre le rail, puis navigation vers « Réglages », activation par Espace.
        press(Key.DirectionLeft)
        moveUntil(Key.DirectionDown, "Réglages", "rail vers Réglages", max = 20)
        press(Key.Spacebar)
        settle(800)
        waitText("Tout est enregistré tout seul.", "ouverture Réglages par Espace")

        // 3. Retour arrière (Backspace hors champ de saisie) revient à l'accueil.
        press(Key.Backspace)
        settle(800)
        waitText("Big Buck Bunny", "retour accueil par Backspace")

        // 4. Retour arrière sur l'accueil ouvre le rail (comme Retour sur Android TV).
        press(Key.Backspace)
        settle(500)
        assertTrue(focusedText().contains("Accueil", ignoreCase = true), "Backspace sur l'accueil doit ouvrir le rail sur Accueil, trouvé : ${focusedText()}")
    }

    @Test
    fun pageUpDownDeplaceLeFocusEtBackspaceNeFermePasUnChampTexte() = runDesktopComposeUiTest(800, 600) {
        mainClock.autoAdvance = false
        val input = InputModeState(InputMode.Remote)
        var backCalled = false
        val first = FocusRequester()
        val fieldFocus = FocusRequester()
        var showField by mutableStateOf(false)
        setContent {
            LsTheme(LsDevice.Tv, inputMode = input) {
                Column(Modifier.onBackKey { backCalled = true }) {
                    if (!showField) {
                        repeat(8) { idx ->
                            LsButton("Ligne $idx", {}, Modifier.then(if (idx == 0) Modifier.focusRequester(first) else Modifier))
                        }
                        LaunchedEffect(Unit) { first.tryFocus() }
                    } else {
                        val state = rememberTextFieldState("abc")
                        BasicTextField(state, Modifier.focusRequester(fieldFocus))
                        LaunchedEffect(Unit) { fieldFocus.tryFocus() }
                    }
                }
            }
        }
        settle(400)
        assertTrue(focusedText().contains("Ligne 0"))

        // PageDown saute plusieurs éléments vers le bas, PageUp remonte.
        press(Key.PageDown)
        assertTrue(focusedText().contains("Ligne 4"), "PageDown doit avancer de 4 lignes, trouvé : ${focusedText()}")
        press(Key.PageUp)
        assertTrue(focusedText().contains("Ligne 0"), "PageUp doit remonter à Ligne 0, trouvé : ${focusedText()}")

        // Backspace hors champ texte appelle onBackKey.
        press(Key.Backspace)
        assertTrue(backCalled, "Backspace hors champ texte doit déclencher onBackKey")

        // Backspace dans un champ texte efface un caractère sans déclencher onBackKey.
        backCalled = false
        showField = true
        settle(400)
        onAllNodes(hasSetTextAction())[0].performKeyInput { pressKey(Key.Backspace) }
        settle(200)
        assertFalse(backCalled, "Backspace dans un champ texte ne doit pas déclencher onBackKey")
    }

    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    @Test
    fun raccourcisMediaEtTvCoherentsEnModeTvSurPc() {
        assertEquals(KeyAction.Chapter(1), PlayerKeys.remoteAction(Key.PageDown))
        assertEquals(KeyAction.Chapter(-1), PlayerKeys.remoteAction(Key.PageUp))
        assertEquals(KeyAction.Next, PlayerKeys.remoteAction(Key.MediaNext))

        fun down(k: Key) = androidx.compose.ui.input.key.KeyEvent(k, androidx.compose.ui.input.key.KeyEventType.KeyDown)
        assertEquals(LiveKey.Back, liveKeyOf(down(Key.Backspace)))
        assertEquals(LiveKey.Back, liveKeyOf(down(Key.Escape)))
        assertEquals(LiveKey.Pause, liveKeyOf(down(Key.Spacebar)))
        assertEquals(LiveKey.Pause, liveKeyOf(down(Key.MediaPlayPause)))
        assertEquals(LiveKey.Toggle, liveKeyOf(down(Key.Enter)))
        assertEquals(LiveKey.Up, liveKeyOf(down(Key.PageUp)))
        assertEquals(LiveKey.Down, liveKeyOf(down(Key.PageDown)))
    }
}
