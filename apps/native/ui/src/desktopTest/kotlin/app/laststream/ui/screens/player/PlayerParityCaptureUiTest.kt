package app.laststream.ui.screens.player

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Tests Compose UI + captures plein écran (1440×900) de la parité lecteur web :
 * HUD + markbar colorée, popover « Réagir ici » + réactions flottantes, markbar interactive, panneau clips, chargeur cinéma.
 */
@OptIn(ExperimentalTestApi::class)
class PlayerParityCaptureUiTest {
    private val captureDir = File(System.getProperty("player.capture.dir") ?: "build/player-screens").apply { mkdirs() }

    private fun playingEngine(): RecordingEngine {
        val fake = FakePlayerEngine()
        fake.mutableState.value = PlayerState(
            positionSec = 240.0,
            durationSec = 3600.0,
            bufferedAheadSec = 180.0,
            started = true,
            chapters = listOf(
                MediaChapter("Intro", 30.0),
                MediaChapter("Acte I : Le départ", 150.0),
                MediaChapter("Acte II : La traversée", 1400.0),
                MediaChapter("Générique de fin", 3360.0),
            ),
        )
        return RecordingEngine(fake)
    }

    private fun savePng(name: String, img: androidx.compose.ui.graphics.ImageBitmap) {
        val out = File(captureDir, name)
        ImageIO.write(img.toAwtImage(), "png", out)
        assertTrue(out.length() > 0, "Capture vide : $out")
    }

    @Test
    fun hudEtMarkbarColoreeEtPopoverReactions() {
        Strings.current = Strings.forLanguage("fr")
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 240.0)
        val engine = playingEngine()

        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides PlayerPanel.None,
                    ) {
                        PlayerScreen(req)
                    }
                }
            }
            waitForIdle()
            onNodeWithText("Réagir ici").assertIsDisplayed()
            onNodeWithContentDescription("Marquer un segment").assertIsDisplayed()
            onNodeWithContentDescription("Mode cinéma").assertIsDisplayed()
            savePng("player-hud-markbar.png", onRoot().captureToImage())

            // Ouvre le popover « Réagir ici » et déclenche un emoji flottant.
            onNodeWithText("Réagir ici").performClick()
            waitForIdle()
            onNodeWithText("Visible : amis").assertIsDisplayed()
            savePng("player-react-popover.png", onRoot().captureToImage())

            onNodeWithText("🔥").performClick()
            waitForIdle()
            savePng("player-reactions-floating.png", onRoot().captureToImage())

            // Ouvre la markbar interactive sur la barre.
            onNodeWithContentDescription("Marquer un segment").performClick()
            waitForIdle()
            onNodeWithText("Début = ici").assertIsDisplayed()
            onNodeWithText("Fin = ici").assertIsDisplayed()
            savePng("player-markbar-popover.png", onRoot().captureToImage())
        }
    }

    @Test
    fun panneauClipsAfficheFriseApercuEtOuvrirDossier() {
        Strings.current = Strings.forLanguage("fr")
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 240.0)
        val engine = playingEngine()

        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides PlayerPanel.Clip,
                    ) {
                        PlayerScreen(req)
                    }
                }
            }
            waitForIdle()
            onNodeWithText("Aperçu").assertIsDisplayed()
            onNodeWithText("Créer l’extrait").assertIsDisplayed()
            savePng("player-clip-picker.png", onRoot().captureToImage())

            onNodeWithText("Créer l’extrait").performClick()
            waitUntil(timeoutMillis = 3_000) {
                onAllNodes(hasText("Ton extrait est prêt")).fetchSemanticsNodes().isNotEmpty()
            }
            onNodeWithText("Ouvrir le dossier").assertIsDisplayed()
            savePng("player-clip-ready.png", onRoot().captureToImage())
        }
    }

    @Test
    fun ecranChargementCinemaAfficheContexteEtEtapes() {
        Strings.current = Strings.forLanguage("fr")
        val ctx = CinemaLoadContext(
            label = "Résumé",
            text = "Un voyage épique à travers les dunes d’Arrakis où Paul Atréides doit unir les Fremen.",
            cast = listOf(
                CastMember("1", "Timothée Chalamet", "Paul Atréides"),
                CastMember("2", "Zendaya", "Chani"),
                CastMember("3", "Rebecca Ferguson", "Dame Jessica"),
            ),
        )
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CinemaLoadingView(
                        model = CinemaLoaderModel(
                            backdropUrl = null,
                            logoUrl = null,
                            title = "Dune : Deuxième Partie",
                            episodeLine = "Film · 2 h 46",
                            step = 1,
                            message = "Connexion à la source…",
                            sourceLabel = "4K HDR · Real-Debrid",
                            context = ctx,
                            canChooseSource = true,
                        ),
                        onCancel = {},
                        onChooseSource = {},
                    )
                }
            }
            mainClock.advanceTimeBy(350)
            mainClock.advanceTimeByFrame()
            onNodeWithText("Dune : Deuxième Partie").assertIsDisplayed()
            onNodeWithText("Connexion à la source…").assertIsDisplayed()
            onNodeWithText("Choisir moi-même").assertIsDisplayed()
            savePng("player-cinema-loader.png", onRoot().captureToImage())
        }
    }
}
