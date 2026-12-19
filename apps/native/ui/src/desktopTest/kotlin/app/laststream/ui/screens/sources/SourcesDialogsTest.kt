package app.laststream.ui.screens.sources

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SourceCatalogText
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.SourceEntry
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Fenêtres de la page Sources avec la liste de la démo : menu d'une ligne (activer, déplacer, catalogues sur l'accueil,
 * retirer), « Que veux-tu ajouter ? » (recherche, tuiles) et chaque formulaire de connexion (extension, Jellyfin,
 * débrideur, IPTV, lien direct, Plex) avec ses erreurs et son succès.
 */
@OptIn(ExperimentalTestApi::class)
class SourcesDialogsTest {
    private val graph = ScreenGraph(null)
    private val nav = FakeNavigator()
    private val opened = mutableListOf<String>()
    private var dialog by mutableStateOf<SourcesDialog?>(null)

    private fun ComposeUiTest.settle(ms: Long = 400) {
        repeat((ms / 50).toInt()) { mainClock.advanceTimeBy(50) }
        waitForIdle()
    }

    private fun ComposeUiTest.has(text: String) = onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(20) {
            if (has(text)) return
            settle(100)
        }
        fail("« $text » absent")
    }

    /** Clic sur le bouton (ou la tuile) [label]. */
    private fun ComposeUiTest.press(label: String) {
        expect(label)
        val nodes = onAllNodes(hasClickAction() and hasText(label, substring = true))
        nodes[nodes.fetchSemanticsNodes().lastIndex].performClick()
        settle()
    }

    private fun ComposeUiTest.type(index: Int, text: String) {
        onAllNodes(hasSetTextAction())[index].performTextInput(text)
        settle(100)
    }

    private fun scene(device: LsDevice = LsDevice.Desktop, steps: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1280, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device, tvWidth = LsTvWidth.SMALL) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides nav,
                        LocalUriHandler provides object : UriHandler { override fun openUri(uri: String) { opened += uri } },
                    ) {
                        val scope = rememberCoroutineScope()
                        val toast = rememberToastState()
                        val reorder = androidx.compose.runtime.remember { ReorderState(graph.sourceList, scope, toast) }
                        val entries by graph.sourceList.entries.collectAsState()
                        Box(Modifier.size(1200.dp, 880.dp)) {
                            Column { StatusDots() }
                            SourcesDialogs(dialog, entries, reorder) { dialog = it }
                        }
                    }
                }
            }
            settle(600)
            steps()
        }
    }

    @androidx.compose.runtime.Composable
    private fun StatusDots() = AddonStatus.entries.forEach { StatusDot(it) }

    private fun entries() = graph.sourceList.entries.value

    @Test
    fun menuDUneLigne() = scene {
        val t = SourcesText.current
        val first = entries().first()
        val enabled = first.enabled
        dialog = SourcesDialog.Actions(first.key)
        settle()
        press(if (enabled) t.disable else t.enable)
        assertEquals(!enabled, entries().first { it.key == first.key }.enabled)
        dialog = SourcesDialog.Actions(first.key)
        settle()
        press(t.moveDown)
        assertEquals(first.key, entries()[1].key)
        dialog = SourcesDialog.Actions(first.key)
        settle()
        press(t.moveUp)
        assertEquals(first.key, entries()[0].key)
        val addon = entries().filterIsInstance<SourceEntry.Addon>().first()
        dialog = SourcesDialog.Actions(addon.key)
        settle()
        press(t.showOnHome)
        assertEquals(!addon.onHome, entries().filterIsInstance<SourceEntry.Addon>().first { it.key == addon.key }.onHome)
        dialog = SourcesDialog.Actions(addon.key)
        settle()
        if (has(t.configure)) press(t.configure)
        dialog = SourcesDialog.Actions(addon.key)
        settle()
        // « Déplacer » (prise à la télécommande) n'existe qu'en TV.
        if (has(t.move)) {
            press(t.move)
            dialog = SourcesDialog.Actions(addon.key)
            settle()
        }
        val before = entries().size
        press(t.remove)
        assertEquals(before - 1, entries().size)
    }

    @Test
    fun catalogueEtLienDirect() = scene {
        val t = SourcesText.current
        dialog = SourcesDialog.Add
        settle()
        expect(t.whatToAdd)
        expect(SourceCatalogText.name("plex", false))
        type(0, "lien")
        press(SourceCatalogText.name("link", false))
        assertEquals(SourcesDialog.Connect("link"), dialog)
        type(0, "pas une adresse")
        press(t.play)
        expect(t.error("invalid_url"))
        dialog = null
        settle()
        dialog = SourcesDialog.Connect("link")
        settle()
        type(0, "https://exemple.fr/films/video.mp4?x=1")
        press(t.play)
        assertTrue(nav.current is Route.Player, "lecteur ouvert : ${nav.current}")
        assertEquals("video.mp4", linkRequest("https://exemple.fr/films/video.mp4?x=1").title.title)
    }

    @Test
    fun extensionServeurDebrideurEtIptv() = scene {
        val t = SourcesText.current
        val before = entries().size
        dialog = SourcesDialog.Connect("stremio")
        settle()
        type(0, "nimporte quoi")
        press(t.addList)
        expect(t.error("invalid_url"))
        dialog = null
        settle()
        dialog = SourcesDialog.Connect("stremio")
        settle()
        type(0, "https://addon.exemple.fr/manifest.json")
        press(t.addList)
        assertEquals(before + 1, entries().size)
        dialog = SourcesDialog.Connect("jellyfin")
        settle()
        press(t.connect)
        expect(t.error("missing_fields"))
        type(0, "http://jellyfin.local")
        type(1, "marie")
        type(2, "secret")
        press(t.connect)
        assertEquals(before + 2, entries().size)
        dialog = SourcesDialog.Connect("realdebrid")
        settle()
        type(0, "CLE")
        press(t.connect)
        assertEquals(before + 3, entries().size)
        dialog = SourcesDialog.Connect("m3u")
        settle()
        type(0, "Ma box")
        type(1, "http://box.local/playlist.m3u")
        press(t.addList)
        assertTrue(graph.sourceList.tvLists.value.any { it.name == "Ma box" })
    }

    @Test
    fun plexParCode() = scene(LsDevice.Tv) {
        val t = SourcesText.current
        val before = entries().size
        dialog = SourcesDialog.Connect("plex")
        settle(800)
        assertEquals(before + 1, entries().size, "serveur Plex ajouté après l'accord")
    }
}
