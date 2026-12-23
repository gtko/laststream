package app.laststream.ui.screens.settings

import app.laststream.core.model.TitleSummary
import app.laststream.core.model.MediaType
import app.laststream.core.model.FeedbackKind
import androidx.compose.runtime.Composable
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
import app.laststream.core.model.LangRuleAction
import app.laststream.core.model.LangRuleOrigin
import app.laststream.core.model.LangRuleTarget
import app.laststream.core.model.LangRulesEngine
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationSource
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class SettingsParityUiTest {
    private fun demo(profileId: String? = "p1"): DemoGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            profileId?.let { g.auth.openProfile(it) }
        }
    }

    private fun ui(g: DemoGraph, test: ComposeUiTest.() -> Unit, content: @Composable () -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) { content() }
                }
            }
            settle()
            test()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1000) {
        repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }
    }

    private fun clickLabel(label: String) = SemanticsMatcher("clic « $label »") {
        it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label
    }

    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.seen(text: String) =
        assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")

    @Test fun avatarStudioLogicAndUiFlow() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals("Nova123", sanitizeAvatarSeed(" Nova 123! "))
        assertEquals("hero:scifi:Nova", buildHeroValue("scifi", "Nova"))
        assertEquals("dicebear:lorelei:Nova", buildDiceBearValue("lorelei", "Nova"))
        assertNotEquals("Nova", nextRandomSeed(0, "Nova"))

        val heroState = AvatarStudioState.initial("hero:fantasy:Luna", "#ff5a36", "Test")
        assertEquals(AvatarStudioTab.Heroes, heroState.tab)
        assertEquals("hero:fantasy:Luna", heroState.resolvedAvatar())
        assertEquals(8, studioVariants(heroState).size)

        val dbState = AvatarStudioState.initial("dicebear:bottts:Orion", "#19c3a6", "Test")
        assertEquals(AvatarStudioTab.DiceBear, dbState.tab)
        assertEquals("dicebear:bottts:Orion", dbState.resolvedAvatar())
        assertEquals(8, studioVariants(dbState).size)

        val initState = dbState.copy(tab = AvatarStudioTab.Initial)
        assertNull(initState.resolvedAvatar())
        assertTrue(studioVariants(initState).isEmpty())

        assertEquals("Initiale", describeAvatarValue(null).first)
        assertEquals("Luna", describeAvatarValue("hero:fantasy:Luna").first)
        assertEquals("Orion", describeAvatarValue("dicebear:bottts:Orion").first)
        assertEquals("Collection", describeAvatarValue("col:mario:peach").first)

        val g = demo()
        Strings.current = Strings.forLanguage("fr")
        coil3.SingletonImageLoader.setSafe {
            coil3.ImageLoader.Builder(coil3.PlatformContext.INSTANCE)
                .coroutineContext(kotlinx.coroutines.Dispatchers.Unconfined)
                .build()
        }
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                        SettingsScreen(SettingsSection.Account)
                    }
                }
            }
            fun settleAndSleep() {
                repeat(4) { mainClock.advanceTimeBy(100); Thread.sleep(20) }
            }
            fun tapIdle(text: String, index: Int = 0) {
                onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
                settleAndSleep()
            }
            settleAndSleep()
            tapIdle("Modifier", 0)
            tapIdle("Studio d’avatar")
            seen("Studio d’avatar")
            tapIdle("Sci-Fi")
            tapIdle("Au hasard")
            tapIdle("DiceBear")
            tapIdle("Bottts")
            tapIdle("Initiale")
            tapIdle("Héros")
            tapIdle("Mettre à jour")
            tapIdle("#19c3a6")
            tapIdle("Appliquer")
            tapIdle("Enregistrer")
            val main = (g.auth.state.value as AuthState.SignedIn).account.profiles.first { it.isMain }
            assertEquals("#19c3a6", main.color)
            assertTrue(main.avatar?.startsWith("hero:scifi:") == true)
        }
    }

    @Test fun conditionalLangRulesUiAndLabels() {
        Strings.current = Strings.forLanguage("fr")
        LangRuleTarget.entries.forEach { assertTrue(langRuleTargetLabel(it).isNotBlank()) }
        LangRuleOrigin.entries.forEach { assertTrue(langRuleOriginLabel(it).isNotBlank()) }
        LangRuleAction.entries.forEach { assertTrue(langRuleActionLabel(it).isNotBlank()) }

        val g = demo()
        val prefs = AppPreferences.of(g.settings)
        ui(g, test = {
            tap("Plus de réglages")
            seen("Règles conditionnelles avancées")
            tap("Charger les exemples")
            assertEquals(3, LangRulesEngine.decode(prefs.options.customLangRules.value).size)
            tap("↓", 0)
            assertEquals(LangRuleTarget.Movie, LangRulesEngine.decode(prefs.options.customLangRules.value).first().target)
            tap("↑", 1)
            assertEquals(LangRuleTarget.Anime, LangRulesEngine.decode(prefs.options.customLangRules.value).first().target)
            tap("Ajouter la règle")
            assertEquals(4, LangRulesEngine.decode(prefs.options.customLangRules.value).size)
            tap("Supprimer", 0)
            assertEquals(3, LangRulesEngine.decode(prefs.options.customLangRules.value).size)
        }) { SettingsScreen(SettingsSection.Languages) }
    }

    @Test fun migrationWizardUiFlow() {
        Strings.current = Strings.forLanguage("fr")
        MigrationSource.entries.forEach {
            assertTrue(migrationSourceLabel(it).isNotBlank())
            assertTrue(migrationSourceHint(it).isNotBlank())
        }
        MigrationCategory.entries.forEach { assertTrue(migrationCategoryLabel(it).isNotBlank()) }

        val g = demo()
        ui(g, test = {
            tap("Démarrer l’import")
            seen("Sources prises en charge")
            tap("Choisir", 0)
            seen("ne les reçoit pas et ne les garde pas")
            onAllNodes(hasSetTextAction())[0].performTextInput("moi@exemple.fr")
            onAllNodes(hasSetTextAction())[1].performTextInput("secret")
            settle(200)
            tap("Lire ma bibliothèque")
            seen("Aperçu · Stremio")
            seen("1 élément(s) ne peuvent pas être repris")
            tap("Ma liste (2)")
            tap("Importer (2)")
            seen("Bilan de l’import · Stremio")
            seen("Chaîne : ni un film ni une série")
            assertTrue(runBlocking { g.watched.isWatched(MediaType.Movie, "133701") })
            tap("Nouvel import")
            seen("Sources prises en charge")
            tap("Choisir", 2)
            tap("Analyser")
            seen("Rien à lire")
            seen("Aucun élément importable")
        }) { SettingsScreen(SettingsSection.Account) }
    }

    @Test fun accountExtrasLogicAndUiFlows() {
        Strings.current = Strings.forLanguage("fr")
        val items = listOf(TitleSummary("1", MediaType.Movie, "Inception"), TitleSummary("2", MediaType.Series, "Élite"))
        assertEquals(items, filterHidden(items, null, ""))
        assertEquals(listOf("1"), filterHidden(items, MediaType.Movie, "").map { it.id })
        assertEquals(listOf("2"), filterHidden(items, MediaType.Series, "elit").map { it.id })

        val badges = AccountExtrasLogic.toggleBadge(emptySet(), "lang-rules")
        assertEquals(badges, AccountExtrasLogic.decodeBadges(AccountExtrasLogic.encodeBadges(badges)))
        assertTrue(AccountExtrasLogic.progressPct(badges) > 0)
        assertEquals(1, AccountExtrasLogic.filterFeatures(badges, FeatureDiscoveryFilter.Done).size)
        assertEquals(AccountExtrasLogic.FEATURES.size - 1, AccountExtrasLogic.filterFeatures(badges, FeatureDiscoveryFilter.Todo).size)

        assertNotNull(feedbackMissing(FeedbackKind.Bug, "", ""))
        assertNotNull(feedbackMissing(FeedbackKind.Idea, "", ""))
        assertNull(feedbackMissing(FeedbackKind.Idea, "Super app", ""))

        assertNotNull(AccountExtrasLogic.validateDeleteConfirmation("", "", false))
        assertNotNull(AccountExtrasLogic.validateDeleteConfirmation("pass", "nope", true))
        assertNull(AccountExtrasLogic.validateDeleteConfirmation("pass", "SUPPRIMER", true))

        val g = demo()
        runBlocking { items.forEach { g.watched.setHidden(it, hidden = true) } }
        ui(g, test = {
            tap("Gérer")
            seen("Inception")
            tap("Films")
            tap("Séries")
            tap("Tous")
            tap("Réafficher", 0)
            seen("titre(s) réaffiché(s)")
            tap("Annuler")
            seen("Inception")
            tap("Tout réafficher")
            seen("Aucun titre masqué")
            assertTrue(runBlocking { g.watched.hidden() }.isEmpty())
        }) { SettingsScreen(SettingsSection.Home) }

        ui(g, test = {
            tap("Écrire")
            tap("Envoyer")
            seen("Dis-nous en quelques mots")
            tap("Idée")
            tap("Lecture")
            onAllNodes(hasSetTextAction())[0].performTextInput("Ajouter un mode hors ligne")
            settle(300)
            tap("Envoyer")
            seen("Merci, c’est envoyé.")
            tap("Fermer")
            tap("Découvrir")
            seen("Ce que Laststream sait faire")
            tap("Marquer découvert", 0)
            tap("Débloquées")
            seen("Débloqué ✓")
            tap("À découvrir")
            tap("Toutes")
        }) { SettingsScreen(SettingsSection.Account) }

        ui(g, test = {
            tap("Supprimer définitivement")
            seen("Saisis ton mot de passe.")
            onAllNodes(hasSetTextAction())[0].performTextReplacement("secret")
            settle(200)
            tap("Supprimer définitivement")
            seen("Tape SUPPRIMER pour confirmer.")
            onAllNodes(hasSetTextAction())[1].performTextReplacement("SUPPRIMER")
            settle(200)
            tap("Supprimer définitivement")
            assertEquals(AuthState.SignedOut, g.auth.state.value)
        }) { SecureDeleteAccountPage(onClose = {}, requireConfirmWord = true) }
    }
}
