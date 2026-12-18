package app.laststream.ui.screens.settings

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Vérification géométrique de la mise en page des Réglages (libellés jamais écrasés en colonne étroite) et du menu
 * déroulant [SettingSelect] (taille valide, sélection d'une option, fermeture sur Échap et Retour arrière).
 */
@OptIn(ExperimentalTestApi::class)
class SettingsLayoutAndSelectTest {
    private fun demo(): DemoGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            g.auth.openProfile("p1")
        }
    }

    private fun ui(
        g: DemoGraph,
        device: LsDevice = LsDevice.Desktop,
        w: Int = 1280,
        h: Int = 800,
        initial: SettingsSection,
        test: ComposeUiTest.() -> Unit,
    ) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(w, h) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                        SettingsScreen(initial)
                    }
                }
            }
            settle()
            test()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1000) {
        repeat((ms / 50).toInt()) { mainClock.advanceTimeBy(50) }
        waitForIdle()
    }

    private fun clickLabel(label: String) = SemanticsMatcher("clic « $label »") {
        it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label
    }

    private fun ComposeUiTest.tap(text: String) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[0].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.assertLabelNotCrushed(text: String, minWidthPx: Float = 140f) {
        mainClock.autoAdvance = true
        try {
            onAllNodesWithText(text, substring = true).onFirst().performScrollTo()
            waitForIdle()
        } finally {
            mainClock.autoAdvance = false
        }
        settle(200)
        val nodes = onAllNodesWithText(text, substring = true).fetchSemanticsNodes()
        assertTrue(nodes.isNotEmpty(), "libellé introuvable : $text")
        val b = nodes.first().boundsInRoot
        assertTrue(b.width >= minWidthPx, "« $text » écrasé en colonne étroite : largeur=${b.width}px < ${minWidthPx}px")
        assertTrue(b.height < b.width, "« $text » trop haut par rapport à sa largeur : ${b.width}×${b.height}px")
    }

    @Test
    fun libellesLanguesEtLectureNonEcrasesSurBureauEtFenetreEtroite() {
        for (width in listOf(1280, 900)) {
            ui(demo(), LsDevice.Desktop, w = width, initial = SettingsSection.Languages) {
                assertLabelNotCrushed("Langue audio principale")
                assertLabelNotCrushed("Langue audio secondaire")
                assertLabelNotCrushed("Langue des sous-titres")
                assertLabelNotCrushed("La piste utilisée en priorité.", minWidthPx = 200f)
                assertLabelNotCrushed("Pays", minWidthPx = 28f)
            }
            ui(demo(), LsDevice.Desktop, w = width, initial = SettingsSection.Playback) {
                assertLabelNotCrushed("Passer l’intro", minWidthPx = 90f)
                assertLabelNotCrushed("Quand j’appuie sur Lire")
                assertLabelNotCrushed("Qualité", minWidthPx = 45f)
            }
        }
    }

    @Test
    fun libellesNonEcrasesEnModeTv() {
        ui(demo(), LsDevice.Tv, w = 1280, h = 720, initial = SettingsSection.Languages) {
            assertLabelNotCrushed("Langue audio principale")
            assertLabelNotCrushed("Langue des sous-titres")
        }
    }

    @Test
    fun menuDeroulantSOuvreAvecTailleValideFermeSurEchapEtSelectionne() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, LsDevice.Desktop, w = 1280, h = 800, initial = SettingsSection.Languages) {
            tap("Langue audio principale")
            val optionNodes = onAllNodes(hasText("Anglais") and hasClickAction()).fetchSemanticsNodes()
            assertTrue(optionNodes.isNotEmpty(), "l'option Anglais doit apparaître dans la fenêtre de sélection")
            val optBounds = optionNodes.first().boundsInRoot
            assertTrue(optBounds.width >= 260f, "option du menu trop étroite : ${optBounds.width}px")
            assertTrue(optBounds.height >= 40f, "option du menu trop basse : ${optBounds.height}px")

            // Fermeture par Échap.
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle()
            assertTrue(onAllNodes(hasText("Japonais") and hasClickAction()).fetchSemanticsNodes().isEmpty(), "Échap doit fermer le menu")

            // Réouverture puis fermeture par Retour arrière.
            tap("Langue audio principale")
            assertTrue(onAllNodes(hasText("Japonais") and hasClickAction()).fetchSemanticsNodes().isNotEmpty())
            onRoot().performKeyInput { pressKey(Key.Backspace) }
            settle()
            assertTrue(onAllNodes(hasText("Japonais") and hasClickAction()).fetchSemanticsNodes().isEmpty(), "Backspace doit fermer le menu")

            // Réouverture puis sélection d'une option.
            tap("Langue audio principale")
            tap("Anglais")
            assertEquals("en", prefs.audioLang)
            assertTrue(onAllNodes(hasText("Japonais") and hasClickAction()).fetchSemanticsNodes().isEmpty(), "le menu doit se fermer après sélection")
        }
    }

    @Test
    fun menuDeroulantFonctionneEnModeTv() {
        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, LsDevice.Tv, w = 1280, h = 720, initial = SettingsSection.Languages) {
            tap("Pays")
            val optionNodes = onAllNodes(hasText("Suisse") and hasClickAction()).fetchSemanticsNodes()
            assertTrue(optionNodes.isNotEmpty(), "l'option Suisse doit apparaître sur TV")
            val optBounds = optionNodes.first().boundsInRoot
            assertTrue(optBounds.width >= 260f, "option du menu TV trop étroite : ${optBounds.width}px")
            tap("Suisse")
            assertEquals("CH", prefs.options.region.value)
        }
    }
}
