package app.laststream.ui.screens

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoFaceRepository
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceDetection
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FacePoint
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.repo.FaceRepository
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerState
import app.laststream.player.VideoFrame
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.LocalPlayerPreview
import app.laststream.ui.screens.player.PlayerPanel
import app.laststream.ui.screens.player.LocalWindowControls
import app.laststream.ui.screens.player.PlayerScreen
import app.laststream.ui.screens.player.WindowControls
import java.io.File
import javax.imageio.ImageIO
import kotlinx.coroutines.awaitCancellation
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * « Qui est à l'écran ? » au lecteur, de bout en bout sur la démo : pause, analyse automatique, cadres et panneau, reprise
 * qui referme ; capture dans build/screens. Sans reconnaissance (TV modeste), la pause garde l'affichage habituel.
 */
@OptIn(ExperimentalTestApi::class)
class WhoRenderTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").resolveSibling("screens").apply { mkdirs() }

    /** Analyse qui s'arrête après avoir repéré les visages : la visée et les points du scan restent affichés. */
    private val scanning = object : FaceRepository by DemoFaceRepository() {
        override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis {
            val box = FaceBox(500f, 200f, 160f, 200f)
            val points = FaceGeometry.TEMPLATE_112.map { FacePoint(box.x + it.x / 112f * box.width, box.y + it.y / 112f * box.height) }
            onEvent(FaceEvent.Spotted(listOf(FaceDetection(box, 0.9f, points)), 1280, 720))
            onEvent(FaceEvent.Comparing(1, 3, null))
            awaitCancellation()
        }
    }

    private fun run(
        tv: Boolean,
        maxHeight: Int,
        name: String,
        faces: FaceRepository = DemoFaceRepository(),
        preview: PlayerPanel? = null,
        playMs: Long = 1500,
        check: ComposeUiTest.(Boolean) -> Unit,
    ) {
        Strings.current = Strings.forLanguage("fr")
        val g = ScreenGraph(null).apply { this.faces = faces }
        val engine = FakePlayerEngine(PlayerState(), PlayerCapabilities(frameCapture = true, maxVideoHeight = maxHeight)).apply {
            frame = VideoFrame(1280, 720, ByteArray(4))
        }
        runDesktopComposeUiTest(if (tv) 1280 else 1440, if (tv) 720 else 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(if (tv) LsDevice.Tv else LsDevice.Desktop, tvWidth = LsTvWidth.SMALL, inputMode = if (tv) InputModeState(InputMode.Remote) else null) {
                    CompositionLocalProvider(
                        LocalAppGraph provides g,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides preview,
                        LocalWindowControls provides object : WindowControls {
                            override val isFullscreen = false
                            override fun toggleFullscreen() {}
                        },
                    ) { PlayerScreen(PlayRequest(g.movie, startSec = 600.0)) }
                }
            }
            settle(playMs)
            engine.setPaused(true)
            settle(2500)
            val shown = onAllNodesWithText(WhoStrings.current.privacy).fetchSemanticsNodes().isNotEmpty()
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(out, "$name.png"))
            check(shown)
        }
    }

    private fun ComposeUiTest.settle(ms: Long) = repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100); Thread.sleep(15) }

    private fun ComposeUiTest.privacyShown() = onAllNodesWithText(WhoStrings.current.privacy).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun analyseAutomatiqueALaPauseBureau() = run(tv = false, maxHeight = 0, name = "lecteur-qui-bureau-1440x900", playMs = 8800) { shown ->
        assertTrue(shown, "panneau affiché")
        // Touche I : referme, puis relance l'analyse ; Échap referme.
        onRoot().performKeyInput { pressKey(Key.I) }
        settle(400)
        assertTrue(!privacyShown(), "I referme")
        onRoot().performKeyInput { pressKey(Key.I) }
        settle(600)
        assertTrue(privacyShown(), "I relance")
        onRoot().performKeyInput { pressKey(Key.Escape) }
        settle(500)
        assertTrue(!privacyShown(), "Retour referme l'analyse")
    }

    @Test
    fun analyseAutomatiqueALaPauseTv() = run(tv = true, maxHeight = 2160, name = "lecteur-qui-tv-1280x720") { shown ->
        assertTrue(shown, "panneau affiché")
        onRoot().performKeyInput { pressKey(Key.Back) }
        settle(500)
        assertTrue(!privacyShown(), "Retour referme l'analyse")
    }

    @Test
    fun pointsDuScanPendantLAnalyse() = run(tv = false, maxHeight = 0, name = "lecteur-qui-scan-1440x900", faces = scanning) { shown ->
        assertTrue(shown)
        assertTrue(onAllNodesWithText("1 sur 3", substring = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun coupeSurTvModeste() = run(tv = true, maxHeight = 1080, name = "lecteur-qui-tv-modeste", preview = PlayerPanel.Who) { shown ->
        assertTrue(!shown, "rien sur une TV ≤ 1080p")
        assertTrue(onAllNodesWithText(WhoStrings.current.lowEndOff, substring = true).fetchSemanticsNodes().isNotEmpty(), "casting seul")
    }
}
