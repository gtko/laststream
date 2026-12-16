package app.laststream.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.PerfProbe
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.home.HomeScreen
import app.laststream.ui.screens.settings.LocalRenderInfo
import app.laststream.ui.screens.settings.SettingsScreen
import app.laststream.ui.screens.settings.SettingsSection
import kotlin.test.Test
import kotlin.test.assertTrue

/** Repère « home » du démarrage (docs/performance.md) et ligne « Rendu graphique » des Réglages. */
@OptIn(ExperimentalTestApi::class)
class PerfMarksTest {
    private fun show(content: @Composable () -> Unit, check: (androidx.compose.ui.test.ComposeUiTest) -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1280, 720) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides ScreenGraph(null),
                        LocalNavigator provides FakeNavigator(),
                        LocalRenderInfo provides "OpenGL (test)",
                    ) { content() }
                }
            }
            repeat(30) {
                mainClock.advanceTimeBy(100)
                Thread.sleep(10)
            }
            check(this)
        }
    }

    @Test
    fun accueilPoseLeRepereHome() {
        val marks = mutableListOf<String>()
        PerfProbe.onMark = { marks += it }
        try {
            show({ HomeScreen() }) { }
        } finally {
            PerfProbe.onMark = null
        }
        assertTrue("home" in marks, "repères : $marks")
    }

    @Test
    fun reglagesAppareilAfficheLeRendu() = show({ SettingsScreen(SettingsSection.Device) }) { t ->
        assertTrue(t.onAllNodes(hasText("OpenGL (test)")).fetchSemanticsNodes().isNotEmpty())
    }
}
