package app.laststream.ui.screens.player

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import kotlin.test.Test

/** Tests Compose UI du lecteur aligné sur le web : barre, sources 4K légères, panneau Social et partage de clip. */
@OptIn(ExperimentalTestApi::class)
class PlayerWebParityUiTest {
    private fun playingEngine(): RecordingEngine {
        val fake = FakePlayerEngine()
        fake.mutableState.value = PlayerState(positionSec = 100.0, durationSec = 7200.0, started = true)
        return RecordingEngine(fake)
    }

    @Test
    fun panneauSourcesAfficheBadgeRecommandeeEtPastillesTechniques() {
        Strings.current = Strings.forLanguage("fr")
        val remux = StreamSource("r", "Film.2160p.BluRay.REMUX.DV.HEVC", "https://x/r", "Addon", "2160p", 60_000_000_000, "fr", score = 99.0)
        val light = StreamSource("l", "Film.2160p.WEB-DL.HDR.HEVC", "https://x/l", "Addon", "2160p", 12_000_000_000, "fr", score = 88.0)
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 100.0)
        SourceHandoff.put(req, listOf(remux, light), null)
        val engine = playingEngine()

        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides PlayerPanel.Sources,
                    ) {
                        PlayerScreen(req)
                    }
                }
            }
            waitForIdle()
            onNodeWithText("RECOMMANDÉ").assertIsDisplayed()
            onNodeWithText("REMUX").assertIsDisplayed()
            onNodeWithText("WEB-DL").assertIsDisplayed()
            onAllNodesWithText("HDR").onFirst().assertIsDisplayed()
            onNodeWithText("Dolby Vision").assertIsDisplayed()
            onNodeWithText("TRIER PAR").assertIsDisplayed()
            onNodeWithText("4K · 2160p").assertIsDisplayed()
        }
    }

    @Test
    fun panneauSourcesFiltreParResolutionLangueEtReinitialise() {
        Strings.current = Strings.forLanguage("fr")
        val s4k = StreamSource("4k", "Film.2160p.WEB-DL.HDR.HEVC.VFF ⚡", "https://x/4k", "Torrentio", "2160p", 12_000_000_000, "fr", score = 95.0)
        val s1080 = StreamSource("hd", "Film.1080p.BluRay.x264.VO", "https://x/hd", "MediaFusion", "1080p", 4_000_000_000, "en", score = 70.0)
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 100.0)
        SourceHandoff.put(req, listOf(s4k, s1080), null)
        val engine = playingEngine()

        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides PlayerPanel.Sources,
                    ) {
                        PlayerScreen(req)
                    }
                }
            }
            waitForIdle()
            onNodeWithText("2 sources").assertIsDisplayed()
            onNodeWithText("En cache ⚡").assertIsDisplayed()
            onAllNodesWithText("VO").onFirst().assertIsDisplayed().performClick()
            waitForIdle()
            onNodeWithText("2 sources (1 affichées)").assertIsDisplayed()
            onNodeWithText("Réinitialiser").assertIsDisplayed().performClick()
            waitForIdle()
            onNodeWithText("2 sources").assertIsDisplayed()
        }
    }

    @Test
    fun panneauSocialPermetDeLancerUneSoireeEtVoirLesAmis() {
        Strings.current = Strings.forLanguage("fr")
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 100.0)
        val engine = playingEngine()

        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine },
                        LocalPlayerPreview provides PlayerPanel.Social,
                    ) {
                        PlayerScreen(req)
                    }
                }
            }
            waitForIdle()
            onNodeWithText("Social · Avec qui ?").assertIsDisplayed()
            onNodeWithText("Avec qui regardes-tu ?", ignoreCase = true).assertIsDisplayed()
            onNodeWithText("Lancer une soirée").assertIsDisplayed().performClick()
            waitForIdle()
            onNodeWithText("Lien d’invitation").assertIsDisplayed()
        }
    }

    @Test
    fun panneauExtraitCreeLeClipEtAfficheLeRetourUtilisateur() {
        Strings.current = Strings.forLanguage("fr")
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 100.0)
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
            onNodeWithText("Partager un extrait").assertIsDisplayed()
            onNodeWithText("10 s").assertIsDisplayed().performClick()
            onNodeWithText("Créer l’extrait").assertIsDisplayed().performClick()
            waitUntil(timeoutMillis = 3_000) {
                onAllNodes(androidx.compose.ui.test.hasText("Ton extrait est prêt")).fetchSemanticsNodes().isNotEmpty()
            }
            onNodeWithText("Ton extrait est prêt").assertIsDisplayed()
            onNodeWithText("Copier le chemin").assertIsDisplayed()
            onNodeWithText("Refaire un extrait").assertIsDisplayed()
        }
    }

    @Test
    fun barreInferieureOuvreSocialEtExtrait() {
        Strings.current = Strings.forLanguage("fr")
        val graph = PlayerGraph(ScreenGraph(null))
        val req = PlayRequest(graph.movie, startSec = 100.0)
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
            onNodeWithContentDescription("Partager un extrait (X)").assertIsDisplayed().performClick()
            waitForIdle()
            onNodeWithText("Partager un extrait").assertIsDisplayed()
        }
    }
}
