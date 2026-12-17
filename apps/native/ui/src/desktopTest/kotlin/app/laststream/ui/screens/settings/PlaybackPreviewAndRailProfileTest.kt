package app.laststream.ui.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.Rail
import app.laststream.ui.design.RailEntries
import app.laststream.ui.design.RailEntry
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.shell.railProfileEntries
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class PlaybackPreviewAndRailProfileTest {
    @Test fun playbackPreviewPureMath() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals(42.0, PlaybackPreviewLogic.watchedMinutes(false, false, false))
        assertEquals(40.0, PlaybackPreviewLogic.watchedMinutes(false, false, true))
        assertEquals(37.5, PlaybackPreviewLogic.watchedMinutes(true, true, true))
        assertEquals("40", PlaybackPreviewLogic.formatMinutes(40.0, comma = true))
        assertEquals("37,5", PlaybackPreviewLogic.formatMinutes(37.5, comma = true))
        assertEquals("37.5", PlaybackPreviewLogic.formatMinutes(37.5, comma = false))
        assertEquals("générique de fin coupé", PlaybackPreviewLogic.skippedDetails(false, false, true))
        assertEquals("récap passé, intro passée", PlaybackPreviewLogic.skippedDetails(true, true, false))

        assertNull(PlaybackPreviewLogic.capHeightOf("auto", null))
        assertEquals(1080, PlaybackPreviewLogic.capHeightOf("auto", 1080))
        assertEquals(1440, PlaybackPreviewLogic.capHeightOf("auto", 1440))
        assertEquals(2160, PlaybackPreviewLogic.capHeightOf("auto", 2160))
        assertEquals(720, PlaybackPreviewLogic.capHeightOf("720p", 2160))

        assertEquals("4K", PlaybackPreviewLogic.capLabel(2160))
        assertEquals("2K", PlaybackPreviewLogic.capLabel(1440))
        assertEquals("1080p", PlaybackPreviewLogic.capLabel(1080))
        assertTrue(qualityLine("auto", 2160).contains("4K"))
        assertTrue(qualityLine("auto", null).contains("définition"))
        assertEquals("Jusqu’en 2K", qualityLine("1440p"))
        assertEquals("Jusqu’en 4K", qualityLine("2160p"))
        assertEquals("Meilleure qualité disponible", qualityLine("unknown"))
    }

    @Test fun railProfileEntriesFilteringAndOrder() {
        Strings.current = Strings.forLanguage("fr")
        val full = railProfileEntries("Changer de profil", "Statistiques", "Se déconnecter", canSwitch = true, isKid = false, isOwner = true)
        assertEquals(listOf("profile:switch", "profile:stats", "profile:features", "profile:admin", "profile:feedback", "profile:signout"), full.map { it.id })
        val kid = railProfileEntries("Changer de profil", "Statistiques", "Se déconnecter", canSwitch = false, isKid = true, isOwner = false)
        assertEquals(listOf("profile:stats", "profile:signout"), kid.map { it.id })
    }

    @Test fun playbackPageShowsPreviewBarAndMoreBadge() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        val g = DemoGraph().also { runBlocking { it.auth.signIn("", ""); it.auth.openProfile("p1") } }
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                    SettingsScreen(SettingsSection.Playback)
                }
            }
        }
        repeat(6) { mainClock.advanceTimeBy(100) }
        assertTrue(onAllNodesWithText("40 min", substring = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(onAllNodesWithText("générique de fin coupé", substring = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(onAllNodesWithText("6", substring = false).fetchSemanticsNodes().isNotEmpty())
        val introSwitch = SemanticsMatcher("switch intro") {
            it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == "Passer l’intro"
        }
        onAllNodes(introSwitch).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        repeat(6) { mainClock.advanceTimeBy(100) }
        assertTrue(onAllNodesWithText("38,5 min", substring = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun railProfileOpensSubmenuInPlaceAndFeaturesFeedbackScreensRender() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        val g = DemoGraph().also { runBlocking { it.auth.signIn("", ""); it.auth.openProfile("p1") } }
        val picked = mutableListOf<String>()
        val showRoute = mutableStateOf("")
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                    Box(Modifier.fillMaxSize()) {
                        when (showRoute.value) {
                            "features" -> FeaturesRouteScreen { showRoute.value = "" }
                            "feedback" -> FeedbackRouteScreen { showRoute.value = "" }
                            else -> Rail(
                                entries = RailEntries.main(),
                                current = "home",
                                onSelect = { picked += it },
                                profileName = "Alex",
                                profileColor = Color(0xFFFF5A36),
                                onProfile = {},
                                forceOpen = true,
                                profileActions = listOf(
                                    RailEntry("profile:features", "Fonctions et badges", LsIcons.Star),
                                    RailEntry("profile:feedback", "Envoyer un feedback", LsIcons.Feedback),
                                ),
                                profileBackLabel = "Retour au menu",
                            )
                        }
                    }
                }
            }
        }
        repeat(4) { mainClock.advanceTimeBy(100) }
        onAllNodesWithText("Alex").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        repeat(4) { mainClock.advanceTimeBy(100) }
        assertTrue(onAllNodesWithText("Retour au menu").fetchSemanticsNodes().isNotEmpty())
        onAllNodesWithContentDescription("Retour au menu").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        repeat(4) { mainClock.advanceTimeBy(100) }
        assertFalse(onAllNodesWithText("Retour au menu").fetchSemanticsNodes().isNotEmpty())
        onAllNodesWithText("Alex").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        repeat(4) { mainClock.advanceTimeBy(100) }
        onAllNodesWithText("Fonctions et badges").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        repeat(4) { mainClock.advanceTimeBy(100) }
        assertEquals(listOf("profile:features"), picked)

        showRoute.value = "features"
        repeat(4) { mainClock.advanceTimeBy(100) }
        assertTrue(onAllNodesWithText("Ce que Laststream sait faire").fetchSemanticsNodes().isNotEmpty())
        showRoute.value = "feedback"
        repeat(4) { mainClock.advanceTimeBy(100) }
        assertTrue(onAllNodesWithText("Envoyer un feedback").fetchSemanticsNodes().isNotEmpty())
    }
}
