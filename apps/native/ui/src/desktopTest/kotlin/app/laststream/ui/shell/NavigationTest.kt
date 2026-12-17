package app.laststream.ui.shell

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.input.key.Key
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
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Parcours complet à la télécommande (flèches, OK, Retour) sur TV : connexion → « Essayer la démo » → profil → accueil
 * → rail → recherche (clavier à l'écran) → résultat → fiche → Retour (focus rendu à la carte).
 */
@OptIn(ExperimentalTestApi::class)
class NavigationTest {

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

    /** Textes du nœud qui a le focus et de ses descendants. */
    private fun ComposeUiTest.focusedText(): String {
        val nodes = onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes()
        fun collect(n: SemanticsNode): List<String> =
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
                (n.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) +
                n.children.flatMap(::collect)
        return nodes.flatMap(::collect).joinToString(" | ")
    }

    private fun ComposeUiTest.assertFocus(text: String, step: String) {
        val f = focusedText()
        assertTrue(f.contains(text, ignoreCase = true), "$step : focus attendu sur « $text », trouvé « $f »")
    }

    /** Appuie sur [key] jusqu'à ce que le focus porte [text] (au plus [max] fois). */
    private fun ComposeUiTest.moveUntil(key: Key, text: String, step: String, max: Int = 10) {
        repeat(max) {
            if (focusedText().contains(text, ignoreCase = true)) return
            press(key)
        }
        assertFocus(text, step)
    }

    private fun ComposeUiTest.waitText(text: String, step: String, present: Boolean = true) {
        repeat(40) {
            if (onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty() == present) return
            settle(100)
        }
        fail("$step : « $text » ${if (present) "absent" else "toujours affiché"}")
    }

    @Test
    fun connexionDemoProfilAccueilRechercheFiche() = runDesktopComposeUiTest(1280, 720) {
        mainClock.autoAdvance = false
        Strings.current = Strings.fr
        // Graphe « réel » déconnecté, qui ne valide jamais le QR : seule la démo fait entrer.
        val graph = CaptureGraph(null, CaptureGraph.Initial.SignedOut)
        setContent {
            CompositionLocalProvider(LocalPlayerEngineFactory provides { FakePlayerEngine() }) {
                App(Platform.AndroidTv, graph, tvWidth = LsTvWidth.SMALL)
            }
        }
        settle(1500)

        // 1. Connexion TV : QR par défaut, focus sur « Utiliser mes identifiants ».
        waitText("Essayer la démo", "connexion", present = false)
        press(Key.Enter)
        waitText("Essayer la démo", "formulaire identifiants")
        moveUntil(Key.DirectionDown, "Essayer la démo", "connexion")
        press(Key.Enter)
        settle(1000)

        // 2. Sélecteur de profils de la démo : premier profil choisi.
        waitText("Qui regarde", "profils")
        assertFocus("Démo", "profils")
        press(Key.Enter)
        settle(1500)

        // 3. Accueil : focus initial sur « Lecture » du hero.
        waitText("Big Buck Bunny", "accueil")
        assertFocus("Lecture", "accueil")

        // 4. Rail : gauche, puis haut jusqu'à Rechercher, OK.
        press(Key.DirectionLeft)
        moveUntil(Key.DirectionUp, "Rechercher", "rail", max = 16)
        press(Key.Enter)
        settle(800)

        // 5. Clavier à l'écran : « s » (3 lignes plus bas que « a ») puis « i ».
        assertFocus("a", "clavier")
        press(Key.DirectionDown, 3)
        assertFocus("s", "clavier")
        press(Key.Enter)
        press(Key.DirectionUp, 2)
        press(Key.DirectionRight, 2)
        assertFocus("i", "clavier")
        press(Key.Enter)
        settle(800) // anti-rebond de 300 ms
        waitText("Résultats", "résultats")

        // 6. Vers la droite jusque dans la zone résultats (clavier → filtre/résultat), puis vers Sintel, OK.
        repeat(10) {
            val f = focusedText()
            if (f.length > 2) return@repeat
            press(Key.DirectionRight)
        }
        if (!focusedText().contains("Sintel", ignoreCase = true)) {
            moveUntil(Key.DirectionDown, "Sintel", "résultat", max = 10)
        }
        press(Key.Enter)
        settle(800)
        waitText("Résultats", "fiche", present = false)

        // 7. Retour : la recherche revient, focus rendu à la carte.
        press(Key.Escape)
        settle(800)
        waitText("Résultats", "retour")
        assertFocus("Sintel", "retour")
    }
}
