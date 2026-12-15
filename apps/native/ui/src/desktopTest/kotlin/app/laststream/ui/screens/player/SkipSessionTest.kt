package app.laststream.ui.screens.player

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.SkipRepository
import app.laststream.core.settings.InMemorySettings
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Saut d'intro / de générique dans le lecteur : segments chargés par la séance, bouton affiché, saut auto selon les réglages. */
@OptIn(ExperimentalTestApi::class)
class SkipSessionTest {
    private class Graph(segments: List<SkipSegment>, val demo: AppGraph = DemoGraph(), auto: Map<String, String> = emptyMap()) : AppGraph by demo {
        override val skips = object : SkipRepository {
            override suspend fun segments(type: MediaType, imdbId: String, episode: EpisodeRef?) = segments
        }
        override val settings = InMemorySettings(auto)
    }

    private val series = TitleSummary("demo-s1", MediaType.Series, "Spring Tales", imdbId = "tt0000001")
    private val intro = SkipSegment(SkipKind.Intro, 0.0, 60.0)

    private fun engine(position: Double) = FakePlayerEngine(PlayerState()).apply {
        onLoad = { it.copy(started = true, paused = false, durationSec = 1400.0, positionSec = position) }
    }

    private fun play(graph: AppGraph, engine: FakePlayerEngine, request: PlayRequest, device: LsDevice = LsDevice.Desktop, block: androidx.compose.ui.test.ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                    ) { PlayerScreen(request) }
                }
            }
            block()
        }
    }

    private fun androidx.compose.ui.test.ComposeUiTest.settle() = repeat(20) { mainClock.advanceTimeBy(100); Thread.sleep(20) }

    @Test
    fun boutonAfficheDansLIntroPuisSauteALaFin() {
        val e = engine(5.0)
        play(Graph(listOf(intro)), e, PlayRequest(series, 1, 1, 5.0)) {
            settle()
            onNodeWithText("Passer l’intro").assertIsDisplayed()
            onNodeWithText("Passer l’intro").performClick()
            settle()
            assertEquals(60.0, e.mutableState.value.positionSec)
        }
    }

    @Test
    fun pasDeBoutonHorsSegment() {
        val e = engine(300.0)
        play(Graph(listOf(intro)), e, PlayRequest(series, 1, 1, 300.0)) {
            settle()
            assertTrue(onAllNodesWithTextCount("Passer l’intro") == 0)
        }
    }

    @Test
    fun sautAutomatiqueSiLeReglageLeDemande() {
        val e = engine(5.0)
        play(Graph(listOf(intro), auto = mapOf(AUTO_SKIP_INTRO to "1")), e, PlayRequest(series, 1, 1, 5.0)) {
            settle()
            assertEquals(60.0, e.mutableState.value.positionSec)
        }
    }

    @Test
    fun recapAutomatiqueEtGeneriqueFinalSansSuiteSansBouton() {
        val recap = SkipSegment(SkipKind.Recap, 0.0, 30.0)
        val e = engine(2.0)
        play(Graph(listOf(recap), auto = mapOf(AUTO_SKIP_RECAP to "1")), e, PlayRequest(series, 1, 1, 2.0)) {
            settle()
            assertEquals(30.0, e.mutableState.value.positionSec)
        }
        val credits = SkipSegment(SkipKind.Credits, 0.0, 30.0)
        val e2 = engine(2.0)
        play(Graph(listOf(credits), auto = mapOf(AUTO_SKIP_RECAP to "1")), e2, PlayRequest(series, 1, 1, 2.0)) {
            settle()
            assertEquals(2.0, e2.mutableState.value.positionSec)
        }
    }

    @Test
    fun generiqueFinalLanceLEpisodeSuivant() {
        val credits = SkipSegment(SkipKind.Credits, 1300.0, 1400.0)
        val e = engine(1310.0)
        play(Graph(listOf(credits)), e, PlayRequest(series, 1, 1, 1310.0)) {
            settle()
            onNodeWithText("Passer le générique").assertIsDisplayed()
            onNodeWithText("Passer le générique").performClick()
            settle()
            assertEquals(2, e.loads.size)
        }
    }

    @Test
    fun boutonDisparuAvecLeFocusRendLaTelecommande() {
        val e = engine(5.0)
        play(Graph(listOf(intro)), e, PlayRequest(series, 1, 1, 5.0), LsDevice.Tv) {
            settle()
            onNodeWithText("Passer l’intro").assertIsDisplayed()
            // La lecture sort du segment : le bouton disparaît alors qu'il a le focus.
            e.mutableState.value = e.mutableState.value.copy(positionSec = 300.0)
            settle()
            assertTrue(onAllNodesWithTextCount("Passer l’intro") == 0)
            onRoot().performKeyInput { keyDown(Key.Enter); keyUp(Key.Enter) }
            settle()
            assertTrue(e.mutableState.value.paused)
        }
    }

    private fun androidx.compose.ui.test.ComposeUiTest.onAllNodesWithTextCount(text: String): Int =
        onAllNodesWithText(text).fetchSemanticsNodes().size
}
