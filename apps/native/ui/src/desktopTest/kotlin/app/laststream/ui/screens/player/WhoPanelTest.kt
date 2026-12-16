package app.laststream.ui.screens.player

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.api.ApiException
import app.laststream.core.demo.DemoPlayback
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.PlaybackRepository
import app.laststream.player.DetectedRegion
import app.laststream.player.FaceDetector
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.VideoFrame
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class WhoPanelTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val dummyJpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte())

    private class CapturingEngine(
        private val frame: VideoFrame? = VideoFrame(640, 360, byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte())),
    ) : PlayerEngine by FakePlayerEngine(PlayerState(positionSec = 42.0, durationSec = 600.0, paused = true, started = true)) {
        override val capabilities = PlayerCapabilities(frameCapture = true)
        override suspend fun captureFrame(maxWidth: Int): VideoFrame? = frame
    }

    private class StubDetector(private val result: List<DetectedRegion>) : FaceDetector {
        override suspend fun detect(frame: VideoFrame): List<DetectedRegion> = result
    }

    @Test
    fun controleurCaptureDetecteEtDemandeAlIa() {
        Strings.current = Strings.forLanguage("fr")
        val g = PlayerGraph()
        val engine = CapturingEngine(VideoFrame(640, 360, dummyJpeg))
        val detector = StubDetector(
            listOf(
                DetectedRegion(0.2f, 0.1f, 0.25f, 0.35f, upsideDown = false, confidence = 0.85f),
                DetectedRegion(0.6f, 0.2f, 0.2f, 0.3f, upsideDown = true, confidence = 0.78f),
            ),
        )
        val ctrl = WhoController(engine, g, scope, detector)
        val req = PlayRequest(g.movie)
        val cast = listOf(CastMember("101", "Camille Laurent", "Claire", "https://img/1.jpg"))

        ctrl.analyze(req, listOf("Drame"), cast, 42.0)
        assertFalse(ctrl.scanning)
        assertNotNull(ctrl.frame)
        assertEquals(2, ctrl.faces.size)
        assertTrue(ctrl.faces[1].upsideDown)
        ctrl.stepFace(1)
        assertEquals(1, ctrl.selectedFace)
        ctrl.selectFace(0)
        assertEquals(0, ctrl.selectedFace)

        ctrl.askAi(req, 42.0, "fr", cast)
        assertFalse(ctrl.aiLoading)
        assertNull(ctrl.aiError)
        assertEquals("Camille Laurent", ctrl.aiAnswer?.actor?.name)

        ctrl.reset()
        assertTrue(ctrl.faces.isEmpty())
        assertNull(ctrl.aiAnswer)
    }

    @Test
    fun controleurGereQuota429() {
        Strings.current = Strings.forLanguage("fr")
        val failingPlayback = object : PlaybackRepository by DemoPlayback {
            override suspend fun askWhoAi(request: WhoAiRequest): Result<WhoAiAnswer> =
                Result.failure(ApiException("ai_quota_month", 429))
        }
        val base = ScreenGraph(null)
        val g = object : AppGraph by base { override val playback = failingPlayback }
        val ctrl = WhoController(CapturingEngine(VideoFrame(640, 360, dummyJpeg)), g, scope, StubDetector(emptyList()))
        val req = PlayRequest(base.movie)
        ctrl.analyze(req, emptyList(), emptyList(), 10.0)
        ctrl.askAi(req, 10.0, "fr", emptyList())
        assertEquals(PlayerTexts.fr.whoAiQuotaMonth, ctrl.aiError)
    }

    @Test
    fun whoPanelComposeAfficheCastingReponseIaEtOuvreFicheActeur() = runDesktopComposeUiTest(600, 900) {
        Strings.current = Strings.forLanguage("fr")
        val base = ScreenGraph(null)
        val aiPlayback = object : PlaybackRepository by DemoPlayback {
            override suspend fun askWhoAi(request: WhoAiRequest): Result<WhoAiAnswer> = Result.success(
                WhoAiAnswer(
                    ok = true,
                    intro = "C’est bien Keanu Reeves sur cette scène.",
                    actor = app.laststream.core.model.WhoAiActor(id = 6384, name = "Keanu Reeves", note = "Acteur canadien", age = 61, birthday = "1964-09-02"),
                    character = app.laststream.core.model.WhoAiCharacter("Neo", "L’Élu"),
                    otherRole = app.laststream.core.model.WhoAiOtherRole("John Wick", 2014),
                    trivia = listOf("Tourné en une seule prise."),
                    model = "google/gemini-4-hydrogen",
                ),
            )
        }
        val g = object : AppGraph by base { override val playback = aiPlayback }
        val engine = CapturingEngine(VideoFrame(640, 360, dummyJpeg))
        val session = PlayerSession(engine, g, AppPreferences(g.settings), scope, PlayRequest(base.movie), lowEnd = false)
        val extras = PlayerExtras(engine, g, scope)
        extras.onLoad(PlayRequest(base.movie)) { emptyList() }
        val subs = SubtitleTools(engine, g, scope) { LangPrefs(listOf("fr"), null) }
        val openedPersons = mutableListOf<String>()

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                    WhoPanel(
                        panelCtx(
                            session = session,
                            extras = extras,
                            subs = subs,
                            state = mutableStateOf(engine.state.value),
                            open = {},
                            close = {},
                            toast = {},
                            openPerson = { openedPersons += it },
                        ),
                    )
                }
            }
        }
        waitForIdle()
        val firstActor = extras.cast.first()
        onNodeWithText(firstActor.name).assertIsDisplayed()
        onNodeWithText(PlayerTexts.fr.whoAskAi).assertIsDisplayed().performClick()
        waitForIdle()
        onNodeWithText("Keanu Reeves").assertIsDisplayed()
        onNodeWithText("Neo").assertIsDisplayed()
        onNodeWithText(PlayerTexts.fr.whoActorPage).assertIsDisplayed().performClick()
        assertEquals(listOf("6384"), openedPersons)

        // Clic direct sur un acteur du casting ouvre aussi sa fiche PersonScreen
        onNodeWithText(firstActor.name).performClick()
        assertEquals(listOf("6384", firstActor.id), openedPersons)
    }
}
