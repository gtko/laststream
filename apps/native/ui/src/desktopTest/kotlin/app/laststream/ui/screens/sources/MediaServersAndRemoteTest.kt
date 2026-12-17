package app.laststream.ui.screens.sources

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
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.AddonSource
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.SourceEntry
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.rememberToastState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

private class MapSettings : Settings {
    private val map = linkedMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

@OptIn(ExperimentalTestApi::class)
class MediaServersAndRemoteTest {

    private fun demo(): DemoGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            g.auth.openProfile("p1")
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1000) {
        repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }
    }

    private fun clickLabel(label: String) =
        SemanticsMatcher("clic « $label »") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label }

    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.seen(text: String) =
        assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")

    @Test
    fun mediaServerErrorLabelsAndSectionAddEditTestRemove() {
        for (code in listOf("missing_url", "invalid_url", "missing_path", "missing_token", "missing_credentials", "other")) {
            assertTrue(mediaServerErrorLabel(code, false).isNotBlank())
            assertTrue(mediaServerErrorLabel(code, true).isNotBlank())
        }
        val settings = MapSettings()
        Strings.current = Strings.forLanguage("fr")
        var changedCount = 0
        runDesktopComposeUiTest(1280, 860) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    MediaServersSection(settings = settings, onChanged = { changedCount++ })
                }
            }
            settle()
            seen("Serveurs multimédias locaux")
            seen("Aucun serveur multimédia local")

            // Ajouter un dossier local (valider d'abord à vide pour couvrir l'erreur, puis remplir)
            tap("+ Dossier local")
            tap("Enregistrer")
            seen("chemin du dossier local est requis")
            val folderFields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[folderFields.lastIndex - 1].performTextInput("Films NAS")
            onAllNodes(hasSetTextAction())[folderFields.lastIndex].performTextInput("/mnt/films")
            settle()
            tap("Tester la connexion")
            seen("En ligne · 2 ms")
            tap("Enregistrer")
            assertEquals(1, changedCount)
            seen("Films NAS")
            seen("/mnt/films")

            // Tester depuis la carte, puis éditer, puis retirer
            tap("Tester")
            seen("En ligne · 2 ms")
            tap("Modifier")
            seen("Modifier le serveur")
            val editFields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[editFields.lastIndex - 1].performTextReplacement("Films Salon")
            settle()
            tap("Enregistrer")
            seen("Films Salon")

            // Ajouter un serveur Kodi via sélecteur
            tap("+ Kodi")
            val kodiFields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[kodiFields.lastIndex - 2].performTextInput("http://kodi.local:8080")
            settle()
            tap("Enregistrer")
            assertEquals(2, readStoredServers(settings).size)
            assertTrue(readStoredServers(settings).any { it.kind == MediaServerKind.Kodi })

            tap("Retirer", 0)
            assertEquals(1, readStoredServers(settings).size)
        }
    }

    @Test
    fun phoneRemoteLogicPureRules() {
        val c1 = PhoneRemoteLogic.generateShortCode(100L)
        val c2 = PhoneRemoteLogic.generateShortCode(200L)
        assertTrue(Regex("^[A-Z2-9]{3}-[A-Z2-9]{3}$").matches(c1))
        assertNotEquals(c1, c2)
        assertEquals("https://app.laststream.tv/remote?code=${c1.replace("-", "")}", PhoneRemoteLogic.pairingUrl(c1))
        assertEquals("5:00", PhoneRemoteLogic.formatCountdown(300))
        assertEquals("0:00", PhoneRemoteLogic.formatCountdown(-5))

        for (st in RemotePairingStatus.entries) {
            if (st == RemotePairingStatus.Ready) {
                assertEquals("", PhoneRemoteLogic.statusMessage(st))
            } else {
                assertTrue(PhoneRemoteLogic.statusMessage(st, false).isNotBlank())
                assertTrue(PhoneRemoteLogic.statusMessage(st, true).isNotBlank())
            }
        }

        val settings = MapSettings()
        assertTrue(PhoneRemoteLogic.isEnabled(settings))
        PhoneRemoteLogic.setEnabled(settings, false)
        assertFalse(PhoneRemoteLogic.isEnabled(settings))

        val list = listOf(PairedPhone("p1", "Pixel 9", true), PairedPhone("p2", "iPhone", false))
        PhoneRemoteLogic.savePhones(settings, list)
        assertEquals(list, PhoneRemoteLogic.loadPhones(settings))
        assertEquals(listOf(PairedPhone("p2", "iPhone", false)), PhoneRemoteLogic.revoke(list, "p1"))
    }

    @Test
    fun phoneRemoteDialogQrPairingAndRevocationFlow() {
        val settings = MapSettings()
        PhoneRemoteLogic.savePhones(
            settings,
            listOf(
                PairedPhone("r1", "Pixel 9", online = true),
                PairedPhone("r2", "iPhone 15", online = false),
            ),
        )
        Strings.current = Strings.forLanguage("fr")
        var dismissed = false
        runDesktopComposeUiTest(1280, 860) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    PhoneRemoteDialog(open = true, onDismiss = { dismissed = true }, settings = settings)
                }
            }
            settle()
            seen("Piloter avec mon téléphone")
            seen("Téléphones appairés")
            seen("Pixel 9")
            seen("connecté")
            seen("iPhone 15")
            seen("hors ligne")

            // Renouveler le code court
            tap("Nouveau code")

            // Révoquer un appareil
            tap("Déconnecter", 0)
            assertEquals(1, PhoneRemoteLogic.loadPhones(settings).size)

            // Désactiver la télécommande sur cet écran puis réactiver
            tap("Ne plus utiliser la télécommande sur cet écran")
            assertFalse(PhoneRemoteLogic.isEnabled(settings))
            seen("La télécommande téléphone est désactivée")
            tap("Réactiver la télécommande")
            assertTrue(PhoneRemoteLogic.isEnabled(settings))

            tap("Fermer")
            assertTrue(dismissed)
        }
    }

    @Test
    fun sourcesScreenWiresQuickToolsAndMediaServers() {
        val g = demo()
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                        SourcesScreen()
                    }
                }
            }
            settle()
            seen("Catalogue d’extensions")
            seen("Télécommande téléphone")
            seen("Serveurs multimédias locaux")

            tap("Télécommande téléphone")
            seen("Piloter avec mon téléphone")
            tap("Fermer")

            tap("Catalogue d’extensions")
            seen("Torrentio")
            tap("Fermer")

            // Actions de ligne : déplacer vers le bas, désactiver, retirer jusqu'à liste vide
            tap("Plus d’actions", 0)
            tap("Descendre")
            tap("Plus d’actions", 0)
            tap("Désactiver")
            while (g.sourceList.entries.value.isNotEmpty()) {
                tap("Plus d’actions", 0)
                tap("Retirer")
            }
            seen("Aucune source")
        }
    }

    @Test
    fun reorderStateAndSourceDialogsConfigureBranch() {
        val g = demo()
        Strings.current = Strings.forLanguage("fr")
        val configurableAddon = SourceEntry.Addon(
            addon = AddonSource("https://torrentio.strem.fun/manifest.json", "Torrentio", "https://torrentio.strem.fun/manifest.json"),
            manifest = AddonManifest("Torrentio", "1.0", "Desc", configurable = true, catalogs = listOf(AddonCatalog("movie", "top", "Top"))),
        )
        runDesktopComposeUiTest(1280, 860) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                        val scope = rememberCoroutineScope()
                        val toast = rememberToastState()
                        val reorder = remember { ReorderState(g.sourceList, scope, toast) }
                        var dialog by remember { mutableStateOf<SourcesDialog?>(SourcesDialog.Actions(configurableAddon.key)) }
                        SourcesDialogs(dialog, listOf(configurableAddon), reorder) { dialog = it }
                    }
                }
            }
            settle()
            val cfgLabel = SourcesText.of("fr").configure
            seen(cfgLabel)
            tap(cfgLabel)
            seen("J’ai compris, continuer")
            tap("Annuler")
        }
    }
}
