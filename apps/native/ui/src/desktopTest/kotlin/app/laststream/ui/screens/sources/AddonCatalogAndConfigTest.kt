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
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AddonSource
import app.laststream.core.model.SourceEntry
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class AddonCatalogAndConfigTest {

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
    fun addonConfigLogicPureRules() {
        assertEquals("https://torrentio.strem.fun/manifest.json", AddonConfigLogic.extractInstallLink("stremio://torrentio.strem.fun/manifest.json"))
        assertEquals("https://a.b/c/manifest.json?k=1", AddonConfigLogic.extractInstallLink("https://a.b/c/manifest.json?k=1"))
        assertEquals("", AddonConfigLogic.extractInstallLink("https://a.b/not-a-manifest"))
        assertEquals("", AddonConfigLogic.extractInstallLink("ftp://a.b/manifest.json"))
        assertEquals("", AddonConfigLogic.extractInstallLink("https://a.b/manifest.json\nline2"))
        assertEquals("", AddonConfigLogic.extractInstallLink(null))

        assertTrue(AddonConfigLogic.canEmbed("https://a.b/configure", "https:"))
        assertFalse(AddonConfigLogic.canEmbed("http://a.b/configure", "https:"))
        assertTrue(AddonConfigLogic.canEmbed("http://a.b/configure", "http:"))
        assertFalse(AddonConfigLogic.canEmbed("javascript:alert(1)", "https:"))

        assertEquals("torrentio.strem.fun", AddonConfigLogic.hostOf("https://www.torrentio.strem.fun/key=secret/manifest.json"))
        assertEquals("", AddonConfigLogic.hostOf("invalid"))
        assertEquals("timeout", AddonConfigLogic.sanitizeError("timeout https://secret.example/key123/manifest.json"))

        assertEquals(
            "https://torrentio.strem.fun/apiKey=abc|lang=fr/manifest.json",
            AddonConfigLogic.resolveManifestUrl("https://torrentio.strem.fun/manifest.json", "", mapOf("apiKey" to "abc", "lang" to "fr")),
        )
        assertEquals(
            "https://custom.addon/manifest.json",
            AddonConfigLogic.resolveManifestUrl("https://base/manifest.json", "stremio://custom.addon/manifest.json", emptyMap()),
        )
        assertEquals("https://torrentio.strem.fun/manifest.json", AddonConfigLogic.resolveManifestUrl("https://torrentio.strem.fun/manifest.json", "", emptyMap()))
        assertEquals("", AddonConfigLogic.resolveManifestUrl("bad", "also-bad", emptyMap()))

        assertEquals("Non testée", AddonConfigLogic.healthLabel(AddonHealthResult()))
        assertEquals("Not tested", AddonConfigLogic.healthLabel(AddonHealthResult(), en = true))
        assertEquals("Test en cours…", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Checking)))
        assertEquals("Opérationnelle · 30 ms", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Ok, 30)))
        assertEquals("Healthy · 30 ms", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Ok, 30), en = true))
        assertEquals("Accessible (sans ressource stream)", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Warn)))
        assertEquals("Inaccessible · boom", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Error, message = "boom https://secret/x")))
        assertEquals("Unreachable", AddonConfigLogic.healthLabel(AddonHealthResult(AddonHealthState.Error), en = true))

        assertEquals(AddonHealthState.Ok, AddonConfigLogic.defaultHealthCheck("https://x.test/manifest.json").state)
        assertEquals(AddonHealthState.Error, AddonConfigLogic.defaultHealthCheck("bad").state)
        assertEquals(2, AddonConfigLogic.defaultFields(en = true).size)
    }

    @Test
    fun addonCatalogLogicFiltersSortsAndDetectsInstalled() {
        val all = AddonCatalogLogic.filter()
        assertTrue(all.size >= 6)
        val subs = AddonCatalogLogic.filter(category = AddonCategory.Subtitles)
        assertTrue(subs.all { it.category == AddonCategory.Subtitles })
        val byQuery = AddonCatalogLogic.filter(query = "kitsu")
        assertEquals(listOf("kitsu-anime"), byQuery.map { it.id })
        val sortedName = AddonCatalogLogic.filter(sort = AddonCatalogSort.Name)
        assertEquals(sortedName.map { it.name.lowercase() }.sorted(), sortedName.map { it.name.lowercase() })
        val sortedCat = AddonCatalogLogic.filter(sort = AddonCatalogSort.Category)
        assertTrue(sortedCat.isNotEmpty())

        val torrentio = all.first { it.id == "torrentio" }
        assertNotNull(torrentio.configureUrl)
        assertNull(all.first { it.id == "opensubtitles-v3" }.configureUrl)

        val entries = listOf(SourceEntry.Addon(AddonSource("https://torrentio.strem.fun/manifest.json", "Torrentio", "https://torrentio.strem.fun/manifest.json")))
        assertTrue(AddonCatalogLogic.isInstalled(torrentio, entries))
        assertFalse(AddonCatalogLogic.isInstalled(all.first { it.id == "comet" }, entries))
    }

    @Test
    fun addonCatalogScreenBrowseInstallConfigureAndHealthTest() {
        val g = demo()
        Strings.current = Strings.forLanguage("fr")
        var closed = false
        runDesktopComposeUiTest(1280, 860) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                        AddonCatalogScreen(onClose = { closed = true })
                    }
                }
            }
            settle()
            seen("Catalogue d’extensions")
            seen("Torrentio")
            seen("OpenSubtitles v3")

            // Filtrer par catégorie Sous-titres puis revenir à Toutes
            tap("Sous-titres")
            seen("OpenSubtitles v3")
            tap("Toutes")

            // Trier par nom
            tap("Nom (A à Z)")

            // Recherche vide -> message aucun résultat puis recherche Torrentio
            onAllNodes(hasSetTextAction())[0].performTextInput("zzzz-inexistant")
            settle()
            seen("Aucune extension")
            onAllNodes(hasSetTextAction())[0].performTextReplacement("Torrentio")
            settle()
            seen("Torrentio")

            // Tester la santé
            tap("Tester")
            seen("Opérationnelle")

            // Installer en 1 clic puis désinstaller
            tap("Installer")
            assertTrue(g.sourceList.entries.value.any { it.name.contains("torrentio", ignoreCase = true) })
            seen("Désinstaller")
            tap("Désinstaller")
            assertFalse(g.sourceList.entries.value.any { it.name.contains("torrentio", ignoreCase = true) })

            // Ouvrir le dialogue de configuration (étape avertissement -> continuer -> tester santé -> appliquer)
            tap("Configurer")
            seen("Configurer Torrentio")
            tap("En savoir plus")
            seen("depuis ses serveurs")
            tap("J’ai compris, continuer")
            seen("Hôte : torrentio.strem.fun")
            tap("Tester la santé")
            seen("Opérationnelle · 42 ms")
            tap("Utiliser ce lien")
            assertTrue(g.sourceList.entries.value.any { it.name.contains("torrentio", ignoreCase = true) })

            tap("Fermer")
            assertTrue(closed)
        }
    }

    @Test
    fun addonConfigDialogHandlesInvalidLinkAndApplyError() {
        Strings.current = Strings.forLanguage("fr")
        var dismissed = false
        runDesktopComposeUiTest(1000, 760) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    AddonConfigDialog(
                        open = true,
                        addonName = "MonAddon",
                        manifestUrl = "https://addon.test/manifest.json",
                        configureUrl = "https://addon.test/configure",
                        onApply = { Result.failure(IllegalStateException("fail https://secret.token/x")) },
                        onDismiss = { dismissed = true },
                    )
                }
            }
            settle()
            tap("J’ai compris, continuer")
            val fields = onAllNodes(hasSetTextAction()).fetchSemanticsNodes()
            onAllNodes(hasSetTextAction())[fields.lastIndex].performTextReplacement("not-a-valid-url")
            settle()
            tap("Utiliser ce lien")
            seen("fail")
            assertFalse(dismissed)

            tap("Annuler")
            assertTrue(dismissed)
        }
    }
}
