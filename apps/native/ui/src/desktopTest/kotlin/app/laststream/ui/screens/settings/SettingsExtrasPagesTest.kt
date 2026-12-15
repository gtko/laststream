package app.laststream.ui.screens.settings

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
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

/** Recherche dans les Réglages, « Mes ambiances » et données de l'appareil, rendues et pilotées (graphe de démonstration). */
@OptIn(ExperimentalTestApi::class)
class SettingsExtrasPagesTest {
    private fun demo(): DemoGraph = DemoGraph().also { g -> runBlocking { g.auth.signIn("", ""); g.auth.openProfile("p1") } }

    private fun ui(g: DemoGraph, device: LsDevice = LsDevice.Desktop, w: Int = 1440, initial: SettingsSection? = null, test: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(w, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) { SettingsScreen(initial) }
                }
            }
            settle()
            test()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1500) = repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }

    private fun clickLabel(label: String) = SemanticsMatcher("clic « $label »") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label }

    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.seen(text: String) = assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")
    private fun ComposeUiTest.unseen(text: String) = assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isEmpty(), "présent : $text " + onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().map { it.config.toString() })

    @Test fun rechercheOuvreLaRubriqueEtDeplie() = ui(demo()) {
        seen("Chercher un réglage")
        onAllNodes(hasSetTextAction())[0].performTextInput("spoiler")
        settle(300)
        seen("Masquer les spoilers")
        tap("Masquer les spoilers")
        settle(2500)
        // Rubrique Lecture ouverte, « Plus de réglages » déplié : la ligne est là, avec son interrupteur.
        seen("Moins de réglages")
        seen("Floute le résumé")
        onAllNodes(hasSetTextAction())[0].performTextInput("zzzz")
        settle(300)
        seen("Aucun réglage ne correspond.")
    }

    @Test fun rechercheSurTelephone() = ui(demo(), LsDevice.Phone, w = 400) {
        onAllNodes(hasSetTextAction())[0].performTextInput("parental")
        settle(300)
        tap("Code parental")
        settle(2000)
        seen("Scènes sensibles")
    }

    @Test fun creerPartagerImporterSupprimerUneAmbiance() {
        val g = demo()
        ui(g, initial = SettingsSection.Appearance) {
            tap("Créer une ambiance")
            onAllNodes(hasSetTextAction())[1].performTextReplacement("Océan")
            settle(300)
            seen("Texte bien lisible")
            onAllNodes(hasSetTextAction())[2].performTextReplacement("#12")
            settle(300)
            seen("Écris # puis 6 chiffres")
            onAllNodes(hasSetTextAction())[2].performTextReplacement("#001122")
            settle(300)
            tap("Enregistrer")
            val prefs = AppPreferences.of(g.settings)
            assertEquals("perso-ocean", prefs.paletteId)
            seen("Perso")
            tap("Code de partage")
            seen("lstheme1.")
            val code = CustomPalettes.encode(prefs.palette)
            tap("Supprimer")
            assertTrue(prefs.customPalettes.isEmpty())
            unseen("Code de partage")
            tap("Importer")
            onAllNodes(hasSetTextAction())[1].performTextInput("rien")
            settle(300)
            tap("Lire")
            seen("Aucune couleur exploitable")
            onAllNodes(hasSetTextAction())[1].performTextReplacement(code)
            settle(300)
            tap("Lire")
            assertEquals("perso-ocean", prefs.paletteId)
            tap("Modifier")
            tap("Annuler")
        }
    }

    @Test fun donneesDeLAppareil() = ui(demo(), initial = SettingsSection.Device) {
        seen("Données de cet appareil")
        seen("titre(s)")
        tap("Vider le cache")
        seen("Cache vidé.")
        onAllNodes(clickLabel("Interface TV"))[0].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    @Test fun billetsDeParrainage() = ui(demo(), initial = SettingsSection.Account) {
        seen("Billets de parrainage")
        seen("Utilisé par Camille")
        seen("Envoyé · valable jusqu’au 2026-12-29")
        tap("Ouvrir", 1)
        seen("LS-DEMO-0003")
        onAllNodes(hasSetTextAction()).fetchSemanticsNodes().size.let { n -> onAllNodes(hasSetTextAction())[n - 1].performTextInput("Regarde !") }
        settle(300)
        tap("Enregistrer le mot")
        seen("Mot enregistré.")
        tap("Marquer comme envoyé")
        seen("Billet envoyé")
        tap("Remettre disponible")
        seen("Billet de nouveau disponible.")
        tap("Nouveau lien")
        seen("LS-DEMO-0003R")
        tap("Fermer")
    }
}
