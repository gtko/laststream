package app.laststream.ui.screens.sources

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.AddonSource
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.PairedPhone
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneRemoteState
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.repo.PhoneRemote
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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Télécommande factice : l'état se règle, les appels sont notés. */
private class FakePhoneRemote(phones: List<PairedPhone>) : PhoneRemote {
    override val state = MutableStateFlow(PhoneRemoteState(PhoneRemoteStatus.Ready, "https://app.test/r#k", phones))
    override val commands: Flow<PhoneCommand> = emptyFlow()
    val calls = mutableListOf<String>()
    override fun showCode(visible: Boolean) { calls += "code=$visible" }
    override fun resume() = Unit
    override fun publish(screen: RemoteScreenState) = Unit
    override fun revoke(id: String?) {
        calls += "revoke=$id"
        state.value = state.value.copy(phones = state.value.phones.filter { id != null && it.id != id })
    }
    override fun forget() { calls += "forget" }
}

@OptIn(ExperimentalTestApi::class)
class SourcesToolsTest {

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
    fun telecommandeTelephoneCodeAppairesEtDeconnexion() {
        for (st in PhoneRemoteStatus.entries) {
            assertTrue(remoteStatusText(st, false).isNotBlank())
            assertTrue(remoteStatusText(st, true).isNotBlank())
        }
        val remote = FakePhoneRemote(listOf(PairedPhone("r1", "Pixel 9", online = true), PairedPhone("r2", "iPhone 15", online = false)))
        Strings.current = Strings.forLanguage("fr")
        var open by mutableStateOf(true)
        runDesktopComposeUiTest(1280, 860) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) { PhoneRemoteDialog(open = open, onDismiss = { open = false }, remote = remote) }
            }
            settle()
            seen("Piloter avec mon téléphone")
            seen("Le code change toutes les 5 minutes")
            seen("Pixel 9")
            seen("connecté")
            seen("iPhone 15")
            seen("hors ligne")

            tap("Déconnecter", 0)
            assertEquals(listOf("iPhone 15"), remote.state.value.phones.map { it.name })
            remote.state.value = PhoneRemoteState(PhoneRemoteStatus.Failed, phones = remote.state.value.phones)
            settle()
            seen("Impossible de préparer le code")

            tap("Ne plus utiliser la télécommande sur cet écran")
            assertFalse(open)
            assertEquals(listOf("code=true", "revoke=r1", "forget", "code=false"), remote.calls)
        }
    }

    @Test
    fun sourcesScreenWiresQuickTools() {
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
