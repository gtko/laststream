package app.laststream.ui.screens.player

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import app.laststream.core.model.PlayRequest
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
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Mode cinéma, carte de chaleur et « regarde aussi » du lecteur. */
@OptIn(ExperimentalTestApi::class)
class PlayerCinemaTest {
    private val duration = 600.0

    private fun DesktopComposeUiTest.count(tagOrText: String, tag: Boolean = false): Int {
        val matcher = if (tag) hasTestTag(tagOrText) else hasText(tagOrText, substring = true)
        return onAllNodes(matcher).fetchSemanticsNodes().size
    }

    private fun DesktopComposeUiTest.option(label: String) {
        onNodeWithText(label).performScrollTo().performClick()
        waitForIdle()
    }

    /** Lecteur ouvert sur le titre que regarde un ami de la démo. */
    private fun withPlayer(body: DesktopComposeUiTest.(FakePlayerEngine) -> Unit) {
        Strings.current = Strings.fr
        val graph = PlayerGraph(ScreenGraph(null))
        val title = runBlocking { graph.social.refresh(); graph.social.friends.value.circle.first { it.watching != null }.watching!!.title }
        val fake = FakePlayerEngine()
        fake.mutableState.value = PlayerState(positionSec = 240.0, durationSec = duration, started = true)
        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph, LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { RecordingEngine(fake) }, LocalPlayerPreview provides PlayerPanel.None,
                    ) { PlayerScreen(PlayRequest(title, startSec = 240.0)) }
                }
            }
            waitForIdle()
            body(fake)
        }
    }

    @Test
    fun leModeMasqueLeSocialPuisSeLeveALaFinDuFilm() = withPlayer { fake ->
        assertEquals(1, count("carte-de-chaleur", tag = true))
        assertEquals(1, count("Camille regarde aussi"))
        val out = File("build/player-screens/player-cinema.png").apply { parentFile.mkdirs() }
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", out)

        onNodeWithContentDescription("Mode cinéma").performClick()
        waitForIdle()
        option("Activer le mode cinéma")
        onNodeWithText("Désactiver le mode cinéma").assertIsDisplayed()
        assertEquals(0, count("carte-de-chaleur", tag = true))
        option("Marqueurs et carte de chaleur")
        assertEquals(1, count("carte-de-chaleur", tag = true), "décoché : la carte revient")
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(out.parentFile, "player-cinema-panneau.png"))

        fake.mutableState.value = fake.mutableState.value.let { it.copy(positionSec = it.durationSec - 0.5) }
        waitForIdle()
        onNodeWithText("Activer le mode cinéma").assertIsDisplayed()
    }

    @Test
    fun laPuceSeCaleSurLAmi() = withPlayer { fake ->
        onNodeWithText("Camille regarde aussi", substring = true).performClick()
        waitForIdle()
        assertTrue(fake.mutableState.value.positionSec != 240.0, "la lecture a sauté à la position de l’ami")
    }

    @Test
    fun uneHeureEcouleeLeveLeMode() {
        var now = 1_000L
        val cinema = PlayerCinema { now }
        cinema.choose(CinemaDuration.Hour)
        cinema.toggleActive()
        cinema.tick(duration, duration)
        assertTrue(cinema.active && cinema.hides(CinemaElement.Notes))
        now += CinemaRules.HOUR_MS
        cinema.tick(10.0, duration)
        assertFalse(cinema.active || cinema.hides(CinemaElement.Notes))
        cinema.toggleActive()
        cinema.toggleActive()
        assertFalse(cinema.active)
    }

    @Test
    fun libellesDansLesDeuxLangues() {
        for (lang in listOf(Strings.fr, Strings.en)) {
            Strings.current = lang
            val texts = CinemaElement.entries.map(CinemaTexts::element) + CinemaDuration.entries.map(CinemaTexts::duration) +
                listOf(0, 1, 2).map { CinemaTexts.watching("Camille", it) }
            assertEquals(texts.size, texts.toSet().size)
        }
        Strings.current = Strings.fr
        assertEquals("Camille et 2 autres regardent aussi", CinemaTexts.watching("Camille", 2))
        assertEquals(Color.Black, heatTint(0, Color.Black, Color.Red))
        assertEquals(Color.Red, heatTint(3, Color.Black, Color.Red))
    }
}
