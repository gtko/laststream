package app.laststream.ui.screens.settings

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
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
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Tests Compose UI de la section Sources dans Réglages et des options de parité (Accueil, Cet appareil, Lecture, Apparence).
 * Si `LS_SCREENSHOT_DIR` est défini, enregistre les captures plein écran Compose (1440×900) dans ce dossier.
 */
@OptIn(ExperimentalTestApi::class)
class SettingsSourcesUiTest {
    private fun demo(profileId: String = "p1"): DemoGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            g.auth.openProfile(profileId)
        }
    }

    private fun ui(
        g: DemoGraph,
        initial: SettingsSection? = null,
        device: LsDevice = LsDevice.Desktop,
        w: Int = 1440,
        h: Int = 900,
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

    private fun ComposeUiTest.settle(ms: Long = 1500) {
        repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }
    }

    private fun clickLabel(label: String) =
        SemanticsMatcher("clic « $label »") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label }

    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.tapLast(text: String) {
        val nodes = onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))
        val count = nodes.fetchSemanticsNodes().size
        assertTrue(count > 0, "introuvable : $text")
        nodes[count - 1].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.seen(text: String) =
        assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")

    private fun ComposeUiTest.maybeSaveScreenshot(filename: String) {
        val dir = System.getenv("LS_SCREENSHOT_DIR")?.takeIf { it.isNotBlank() } ?: return
        val bytes = Image.makeFromBitmap(onRoot().captureToImage().asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)?.bytes ?: return
        File(dir).mkdirs()
        File(dir, filename).writeBytes(bytes)
    }

    @Test
    fun sectionSourcesDansReglagesEtActions() {
        val g = demo()
        ui(g, initial = SettingsSection.Sources) {
            seen("Sources")
            seen("3 source(s) · 2 activée(s)")
            seen("Plex du salon")
            seen("Films libres")
            seen("Jellyfin du NAS")
            seen("Vérifier les sources")
            seen("Ajouter une source")
            seen("TV et chaînes")
            seen("Ajouter une playlist IPTV")
            maybeSaveScreenshot("settings-sources.png")

            // Vérifier les sources
            tap("Vérifier les sources")
            seen("Sources vérifiées.")

            // Ajouter Premiumize via « Que veux-tu ajouter ? »
            tap("Ajouter une source")
            seen("Que veux-tu ajouter ?")
            seen("Real-Debrid")
            seen("AllDebrid")
            seen("TorBox")
            seen("Premiumize")
            seen("Extension Stremio")
            tap("Premiumize")
            seen("Trouver ma clé sur Premiumize")
            val fields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[fields.lastIndex].performTextInput("pm-secret-key")
            settle(300)
            tap("Connecter")
            assertTrue(g.sourceList.entries.value.any { it.name == "Premiumize" })

            // Ajouter une extension Stremio avec preset recommandé
            tap("Ajouter une source")
            tap("Extension Stremio")
            seen("Extensions populaires")
            tap("Torrentio")
            tapLast("Ajouter")
            assertTrue(g.sourceList.entries.value.any { it.name.contains("torrentio", ignoreCase = true) })

            // Renommer la première source via son menu « … »
            tap("Plus d’actions", 0)
            tap("Renommer")
            val renameFields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[renameFields.lastIndex].performTextReplacement("Plex Salon HD")
            settle(300)
            tapLast("Enregistrer")
            assertEquals("Plex Salon HD", g.sourceList.entries.value.first().name)

            // Ajouter puis retirer une playlist IPTV
            tap("Ajouter une playlist IPTV")
            val iptvFields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[iptvFields.lastIndex - 1].performTextInput("Ma TV")
            onAllNodes(hasSetTextAction())[iptvFields.lastIndex].performTextInput("http://tv.local/list.m3u")
            settle(300)
            tapLast("Ajouter")
            assertEquals(1, g.sourceList.tvLists.value.size)
            seen("Ma TV")
            tapLast("Retirer")
            assertTrue(g.sourceList.tvLists.value.isEmpty())
        }
    }

    @Test
    fun rechercheSourcesEtPariteAccueilAppareil() {
        val g = demo()
        assertTrue(searchSettings("alldebrid", settingsIndex(SettingsSection.entries)).any { it.section == SettingsSection.Sources })
        assertTrue(searchSettings("stremio", settingsIndex(SettingsSection.entries)).any { it.section == SettingsSection.Sources })
        assertTrue(searchSettings("iptv", settingsIndex(SettingsSection.entries)).any { it.section == SettingsSection.Sources })

        // Accueil : interrupteur « Seulement ce que je possède »
        ui(g, initial = SettingsSection.Home) {
            seen("Seulement ce que je possède")
            assertTrue(g.sourceList.ownedOnly.value)
            tap("Seulement ce que je possède")
            assertFalse(g.sourceList.ownedOnly.value)
        }

        // Cet appareil : Stockage + Moteur de lecture
        val prefs = AppPreferences.of(g.settings)
        ui(g, initial = SettingsSection.Device) {
            seen("Stockage")
            seen("Moteur de lecture")
            maybeSaveScreenshot("settings-device.png")
            tap("Moteur de lecture")
            tap("VLC intégré")
            assertEquals("libvlc", prefs.options.desktopEngine.value)
        }

        // Captures optionnelles Lecture et Apparence
        ui(g, initial = SettingsSection.Playback) {
            seen("Passer l’intro")
            maybeSaveScreenshot("settings-playback.png")
        }
        ui(g, initial = SettingsSection.Appearance) {
            seen("Ambiance")
            maybeSaveScreenshot("settings-appearance.png")
        }
    }
}
