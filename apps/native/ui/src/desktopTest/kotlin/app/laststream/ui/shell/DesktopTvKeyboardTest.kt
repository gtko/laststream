package app.laststream.ui.shell

import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.screens.settings.AppPreferences
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlin.test.fail
import kotlin.time.Duration.Companion.minutes

/**
 * App bureau en interface TV (Réglages › Cet appareil, ou Ctrl+Alt+T) : le clavier pilote comme une télécommande.
 * Flèches = D-pad (rail, rangées, fiche, réglages, lecteur), Entrée = OK, Échap / Retour arrière = Retour, focus jamais
 * perdu.
 */
/** L'app entière, sur une machine chargée (tests en parallèle) : plus que la minute par défaut. */
private val SLOW = 4.minutes

/** Vignette d'affiche (type et année), pas un bouton ni une carte « Reprendre » qui lance la lecture. */
private val POSTER = Regex("(Film|Série) · \\d{4}")

@OptIn(ExperimentalTestApi::class)
class DesktopTvKeyboardTest {
    private var focusManager: FocusManager? = null

    private fun ComposeUiTest.settle(ms: Long = 600) {
        repeat((ms / 50).toInt()) { mainClock.advanceTimeBy(50); Thread.sleep(5) }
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
                listOfNotNull(n.config.getOrNull(SemanticsActions.OnClick)?.label) + n.children.flatMap(::collect)
        return nodes.flatMap(::collect).joinToString(" | ")
    }

    private fun ComposeUiTest.focusDebug(): String =
        onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes().joinToString { "${it.id}@${it.boundsInRoot}" } +
            ""

    private fun ComposeUiTest.moveUntil(key: Key, text: String, step: String, max: Int = 16) {
        repeat(max) {
            if (focusedText().contains(text, ignoreCase = true)) return
            press(key)
        }
        assertTrue(focusedText().contains(text, ignoreCase = true), "$step : focus attendu sur « $text », trouvé « ${focusedText()} » ${focusDebug()}")
    }

    private fun ComposeUiTest.waitText(text: String, step: String) {
        repeat(40) {
            if (onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()) return
            settle(100)
        }
        fail("$step : « $text » absent")
    }

    /** App bureau, profil ouvert ; [tv] : interface TV déjà choisie sur l'appareil. */
    private fun ComposeUiTest.start(tv: Boolean = true): CaptureGraph {
        mainClock.autoAdvance = false
        Strings.current = Strings.fr
        val graph = CaptureGraph(null)
        if (tv) graph.settings.set(AppPreferences.TV_UI, "1")
        setContent {
            focusManager = LocalFocusManager.current
            App(Platform.Desktop, graph)
        }
        settle(2500)
        return graph
    }

    @Test
    fun flechesEntreeEchapEtRetourArriereCommeLaTelecommande() = runDesktopComposeUiTest(1440, 900, testTimeout = SLOW) {
        start()
        assertTrue(focusedText().contains("Lecture"), "focus de départ sur « Lecture » du hero : ${focusedText()}")
        // Rangées : ↓ entre dans les rangées (Reprendre, amis, scènes… puis les affiches), → avance d'une carte.
        val card = firstPosterWithNeighbour()
        press(Key.DirectionLeft)
        assertEquals(card, focusedText(), "← revient à la carte")
        // Rail : ← jusqu'au rail, ↑ le parcourt, → rend la main à la page.
        moveUntil(Key.DirectionLeft, "Accueil", "rail ouvert sur la page courante", max = 3)
        press(Key.DirectionUp)
        assertTrue(focusedText().contains("Rechercher"), "↑ dans le rail : ${focusedText()}")
        press(Key.DirectionRight)
        settle(400)
        assertFalse(focusedText().contains("Rechercher"), "→ quitte le rail")
        // Fiche : Entrée ouvre, Échap revient avec le focus sur la carte.
        moveUntil(Key.DirectionDown, card.substringBefore(" |"), "carte", max = 4)
        press(Key.Enter)
        settle(1500)
        val inDetail = focusedText()
        assertNotEquals(card, inDetail, "Entrée ouvre la fiche (focus sur son action) : $inDetail")
        press(Key.DirectionDown)
        assertNotEquals(inDetail, focusedText(), "↓ se déplace dans la fiche")
        press(Key.Escape)
        settle(1500)
        assertEquals(card, focusedText(), "Échap revient à la carte")
        press(Key.Enter)
        settle(1500)
        press(Key.Backspace)
        settle(1500)
        assertEquals(card, focusedText(), "Retour arrière revient aussi à la carte")
        // Bout de rangée : → n'en sort pas (ni vers les points du bandeau, ni ailleurs), comme remote/spatial.ts.
        var last = ""
        repeat(30) {
            if (last == focusedText()) return@repeat
            last = focusedText()
            press(Key.DirectionRight)
        }
        assertTrue(POSTER.containsMatchIn(focusedText()), "→ au bout de la rangée reste sur la dernière affiche : ${focusedText()} ${focusDebug()}")
        press(Key.DirectionRight)
        assertEquals(last, focusedText(), "→ au bout de la rangée ne bouge plus")
    }

    /**
     * Descend aux flèches jusqu'à une affiche (« Film · 2024 ») qui a une voisine à droite (→ y mène, sur une autre
     * affiche) ; renvoie le texte de la première, le focus restant sur la voisine.
     */
    private fun ComposeUiTest.firstPosterWithNeighbour(): String {
        repeat(12) {
            press(Key.DirectionDown)
            val here = focusedText()
            if (POSTER.containsMatchIn(here)) {
                press(Key.DirectionRight)
                val next = focusedText()
                if (next != here) {
                    assertTrue(POSTER.containsMatchIn(next), "→ passe à la carte suivante de la rangée : $next")
                    return here
                }
            }
        }
        fail("aucune affiche avec voisine atteinte au ↓ : ${focusedText()}")
    }

    @Test
    fun focusPerduRepris() = runDesktopComposeUiTest(1440, 900, testTimeout = SLOW) {
        start()
        runOnIdle { focusManager!!.clearFocus(true) }
        settle(300)
        assertEquals("", focusedText())
        press(Key.DirectionDown)
        assertNotEquals("", focusedText(), "la flèche suivante rentre dans la page")
        press(Key.DirectionDown)
        assertNotEquals("", focusedText())
    }

    @Test
    fun reglagesAuClavier() = runDesktopComposeUiTest(1440, 900, testTimeout = SLOW) {
        start()
        press(Key.DirectionLeft)
        moveUntil(Key.DirectionDown, "Réglages", "rail")
        press(Key.Enter)
        settle(1500)
        waitText("Lecture", "réglages")
        val nav = focusedText()
        assertNotEquals("", nav, "le menu des réglages a le focus")
        press(Key.DirectionDown)
        assertNotEquals(nav, focusedText(), "↓ parcourt le menu")
        press(Key.DirectionUp)
        press(Key.DirectionRight)
        val row = focusedText()
        assertNotEquals(nav, row, "→ entre dans la page : $row")
        press(Key.DirectionDown)
        assertNotEquals(row, focusedText(), "↓ passe à la ligne suivante")
        press(Key.Escape)
        settle(1500)
        assertFalse(onAllNodes(hasText("Taille de la mémoire tampon")).fetchSemanticsNodes().isNotEmpty(), "Échap quitte les réglages")
    }

    @Test
    fun lecteurAuClavier() = runDesktopComposeUiTest(1440, 900, testTimeout = SLOW) {
        start()
        assertTrue(focusedText().contains("Lecture"))
        press(Key.Enter)
        settle(3000)
        // Aucune source dans ce graphe : le lecteur s'arrête sur l'erreur, sélection sur « Réessayer ».
        waitText("Réessayer", "lecteur")
        val first = focusedText()
        assertTrue(first.isNotEmpty(), "le lecteur a le focus")
        press(Key.DirectionRight)
        press(Key.DirectionLeft)
        press(Key.Escape)
        settle(1500)
        assertTrue(focusedText().contains("Lecture"), "Échap ferme le lecteur, focus rendu au hero : ${focusedText()}")
    }

    @Test
    fun ctrlAltTBasculeLInterfaceTv() = runDesktopComposeUiTest(1440, 900, testTimeout = SLOW) {
        val graph = start(tv = false)
        val prefs = AppPreferences.of(graph.settings)
        assertFalse(prefs.tvUi)
        val toggle = {
            onRoot().performKeyInput { keyDown(Key.CtrlLeft); keyDown(Key.AltLeft); pressKey(Key.T); keyUp(Key.AltLeft); keyUp(Key.CtrlLeft) }
            settle(1500)
        }
        toggle()
        assertTrue(prefs.tvUi, "Ctrl+Alt+T passe en interface TV")
        press(Key.DirectionDown)
        assertNotEquals("", focusedText(), "les flèches pilotent aussitôt")
        toggle()
        assertFalse(prefs.tvUi, "Ctrl+Alt+T revient à l'interface ordinateur")
    }
}
