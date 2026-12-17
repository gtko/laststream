package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.FriendNote
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.player.AspectOverride
import app.laststream.player.PictureMode
import app.laststream.player.PicturePreset
import app.laststream.player.PictureSettings
import app.laststream.player.PlayerFx
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.words.WordsScreen
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private class TestMemorySettings : Settings {
    private val map = mutableMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

/** Tests Compose UI desktop pour les 4 lots avancés du lecteur (PiP, Image/Audio, ScrubThumb, Sensible/Karaoké/Mes mots). */
@OptIn(ExperimentalTestApi::class)
class PlayerAdvancedUiTest {
    private fun sampleRequest() = PlayRequest(
        TitleSummary("m1", MediaType.Movie, "Interstellar", year = 2014),
        startSec = 120.0,
    )

    @Test
    fun miniPlayerHostDesktopEtMobileControls() {
        Strings.current = Strings.forLanguage("fr")
        val fake = FakePlayerEngine().apply { mutableState.value = PlayerState(positionSec = 120.0, durationSec = 600.0, paused = false, started = true) }
        val mini = MiniPlayerState()
        mini.minimize(sampleRequest(), fake, "Chapitre 2")
        var expanded: PlayRequest? = null

        runDesktopComposeUiTest(1280, 720) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    MiniPlayerHost(mini, onExpand = { expanded = it })
                }
            }
            waitForIdle()
            onNodeWithTag("mini-player-card").assertIsDisplayed()
            onNodeWithText("Interstellar").assertIsDisplayed()
            onNodeWithText("Chapitre 2").assertIsDisplayed()
            onNodeWithContentDescription("Pause").performClick()
            waitForIdle()
            assertTrue(fake.state.value.paused)
            onNodeWithContentDescription("Agrandir").performClick()
            waitForIdle()
            assertEquals("m1", expanded?.title?.id)
        }

        // Barre mobile sous 640 dp + fermeture
        mini.minimize(sampleRequest(), fake, "Chapitre 2")
        runDesktopComposeUiTest(420, 760) {
            setContent {
                LsTheme(LsDevice.Phone) {
                    MiniPlayerHost(mini, onExpand = {})
                }
            }
            waitForIdle()
            onNodeWithTag("mini-player-bar").assertIsDisplayed()
            onNodeWithContentDescription("Fermer").performClick()
            waitForIdle()
            assertFalse(mini.minimized)
        }
    }

    @Test
    fun playerPicturePanelPrereglagesCurseursEtModeNuit() {
        Strings.current = Strings.forLanguage("fr")
        var currentSettings = PictureSettings()
        var night = false
        var mode = PictureMode.Off

        runDesktopComposeUiTest(600, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    var s by remember { mutableStateOf(currentSettings) }
                    var n by remember { mutableStateOf(night) }
                    var m by remember { mutableStateOf(mode) }
                    PlayerPicturePanel(
                        settings = s,
                        nightAudio = n,
                        nightAudioSupported = true,
                        pictureMode = m,
                        pictureModes = setOf(PictureMode.Film, PictureMode.Anime),
                        onPreset = { p -> s = PlayerFx.presetSettings(p); currentSettings = s },
                        onSettings = { next -> s = next; currentSettings = s },
                        onReset = { s = PictureSettings(); currentSettings = s },
                        onToggleNight = { n = !n; night = n },
                        onPictureMode = { pm -> m = pm; mode = pm },
                    )
                }
            }
            waitForIdle()
            onNodeWithTag("picture-panel").assertIsDisplayed()
            onNodeWithText("Cinéma").performClick()
            waitForIdle()
            assertEquals(PicturePreset.Cinema, currentSettings.preset)
            assertEquals(8, currentSettings.contrast)

            onNodeWithText("21:9").performClick()
            waitForIdle()
            assertEquals(AspectOverride.Ratio21x9, currentSettings.aspectOverride)

            onNodeWithText("Désactivé").performClick()
            waitForIdle()
            assertTrue(night)

            onNodeWithTag("picture-reset").performClick()
            waitForIdle()
            assertEquals(PictureSettings(), currentSettings)
        }
    }

    @Test
    fun scrubThumbPreviewEtSensitiveBanner() {
        Strings.current = Strings.forLanguage("fr")
        val info = SeekHoverInfo(
            clock = "14:20",
            label = "Scène 4",
            quote = "« On y va ! »",
            hoveredNotes = listOf(FriendNote("n1", "Alex", "#FF6B6B", 860.0, emoji = true, body = "🔥", createdAt = 1000L)),
        )
        var skipped = false
        var revealed = false

        runDesktopComposeUiTest(900, 500) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    Box(Modifier.fillMaxSize()) {
                        ScrubThumbPreview(
                            info = info,
                            cursorPx = 300f,
                            barWidthPx = 700f,
                            thumbnailUrl = null,
                            modifier = Modifier.align(Alignment.BottomStart),
                        )
                        SensitiveSceneBanner(
                            decision = SensitiveDecision(
                                hidden = true,
                                action = SensitiveAction.Blur,
                                reasons = listOf(SensitiveCategory.Violence),
                                skipToSec = 240.0,
                            ),
                            onSkip = { skipped = true },
                            onRevealOnce = { revealed = true },
                        )
                    }
                }
            }
            waitForIdle()
            onNodeWithTag("scrub-thumb-preview").assertIsDisplayed()
            onNodeWithText("14:20").assertIsDisplayed()
            onNodeWithText("Scène 4").assertIsDisplayed()
            onNodeWithTag("sensitive-scene-overlay").assertIsDisplayed()
            onNodeWithText("Passer").performClick()
            onNodeWithText("Afficher").performClick()
            assertTrue(skipped && revealed)
        }
    }

    @Test
    fun karaokeSubtitleBarClicMotSauvegardeEtWordsScreenRevision() {
        Strings.current = Strings.forLanguage("fr")
        val store = TestMemorySettings()
        val repo = WordsNotebookRepository(store)
        val line = KaraokeLine(words = listOf("Brave", "new", "world"), lit = 1, partial = 0.8f, translation = "Le meilleur des mondes")
        var clickedWord: String? = null
        var openedNotebook = false

        runDesktopComposeUiTest(900, 500) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    KaraokeSubtitleBar(
                        line = line,
                        lang = "en",
                        title = "Aldous",
                        mediaKey = "m9",
                        timeSec = 55.0,
                        notebook = repo,
                        onWordClick = { clickedWord = it.word },
                        onOpenNotebook = { openedNotebook = true },
                    )
                }
            }
            waitForIdle()
            onNodeWithTag("karaoke-subtitle-bar").assertIsDisplayed()
            onNodeWithText("Brave").performClick()
            waitForIdle()
            assertEquals("Brave", clickedWord)
            onNodeWithTag("word-lookup-popover").assertIsDisplayed()
            onNodeWithText("Ajouter au carnet").performClick()
            waitForIdle()
            onNodeWithText("Dans ton carnet ✓").assertIsDisplayed()
            assertTrue(repo.contains("Brave", "en"))
            onNodeWithText("Mes mots").performClick()
            waitForIdle()
            assertTrue(openedNotebook)
        }

        // Maintenant test de WordsScreen : liste, séance de révision SM-2 et écran de fin
        val graph = ScreenGraph(null)
        runDesktopComposeUiTest(1100, 800) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides FakeNavigator()) {
                        WordsScreen(repository = repo, nowProvider = { Long.MAX_VALUE / 2 })
                    }
                }
            }
            waitForIdle()
            onNodeWithTag("words-screen").assertIsDisplayed()
            onNodeWithText("Mon carnet de mots").assertIsDisplayed()
            onNodeWithText("Brave").assertIsDisplayed()
            onNodeWithTag("words-start-review").performClick()
            waitForIdle()
            onNodeWithTag("words-review-card").assertIsDisplayed()
            onNodeWithTag("words-flip").performClick()
            waitForIdle()
            onNodeWithText("Facile · 4 jours").performClick()
            waitForIdle()
            onNodeWithTag("words-review-done").assertIsDisplayed()
            onNodeWithText("Retour au carnet").performClick()
            waitForIdle()
            onNodeWithText("Retirer").performClick()
            waitForIdle()
            onNodeWithTag("words-empty").assertIsDisplayed()
        }
    }
}
