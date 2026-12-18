package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.api.ApiException
import app.laststream.core.demo.DemoPlayback
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.FaceBox
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiCharacter
import app.laststream.core.model.WhoAiOtherRole
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.PlaybackRepository
import app.laststream.player.CastPortraitRef
import app.laststream.player.DetectedRegion
import app.laststream.player.FaceDetector
import app.laststream.player.FaceRecognitionMatch
import app.laststream.player.FaceRecognizer
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.VideoFrame
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import java.io.File
import javax.imageio.ImageIO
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
        private val gate: CompletableDeferred<Unit>? = null,
    ) : PlayerEngine by FakePlayerEngine(PlayerState(positionSec = 42.0, durationSec = 600.0, paused = true, started = true, videoWidth = 1280, videoHeight = 720)) {
        var captureCalls = 0
        override val capabilities = PlayerCapabilities(frameCapture = true)
        override suspend fun captureFrame(maxWidth: Int): VideoFrame? {
            captureCalls++
            gate?.await()
            return frame
        }
    }

    private class StubDetector(private val result: List<DetectedRegion>) : FaceDetector {
        override suspend fun detect(frame: VideoFrame): List<DetectedRegion> = result
    }

    private class StubRecognizer(private val result: List<FaceRecognitionMatch> = emptyList()) : FaceRecognizer {
        override suspend fun identify(
            frame: VideoFrame,
            faces: List<DetectedRegion>,
            cast: List<CastPortraitRef>,
        ): List<FaceRecognitionMatch> = result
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
        val ctrl = WhoController(engine, g, scope, detector, StubRecognizer())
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
        assertEquals("Camille Laurent", ctrl.identifiedByFace[0]?.actor?.name)

        // Changer de visage conserve la réponse IA du visage #0
        ctrl.selectFace(1)
        assertNull(ctrl.aiAnswer)
        ctrl.selectFace(0)
        assertEquals("Camille Laurent", ctrl.aiAnswer?.actor?.name)

        ctrl.reset()
        assertTrue(ctrl.faces.isEmpty())
        assertTrue(ctrl.identifiedByFace.isEmpty())
        assertNull(ctrl.aiAnswer)
    }

    @Test
    fun reconnaissanceLocaleIdentifieAutomatiquementSansIa() {
        Strings.current = Strings.forLanguage("fr")
        val g = PlayerGraph()
        val engine = CapturingEngine(VideoFrame(640, 360, dummyJpeg))
        val detector = StubDetector(listOf(DetectedRegion(0.2f, 0.1f, 0.25f, 0.35f, confidence = 0.9f)))
        val recognizer = StubRecognizer(
            listOf(FaceRecognitionMatch(0, "101", "Camille Laurent", "Claire", "https://img/1.jpg", 86)),
        )
        val ctrl = WhoController(engine, g, scope, detector, recognizer)
        val req = PlayRequest(g.movie)
        val cast = listOf(CastMember("101", "Camille Laurent", "Claire", "https://img/1.jpg"))

        ctrl.analyze(req, listOf("Drame"), cast, 10.0)
        assertFalse(ctrl.scanning)
        assertEquals("Camille Laurent", ctrl.aiAnswer?.actor?.name)
        assertEquals("Claire", ctrl.aiAnswer?.character?.name)
        assertEquals("local", ctrl.aiAnswer?.model)
        assertEquals("Camille Laurent", ctrl.identifiedByFace[0]?.actor?.name)
    }

    @Test
    fun controleurNAnnulePasUnScanEnCoursEtRetenteSurForce() {
        Strings.current = Strings.forLanguage("fr")
        val g = PlayerGraph()
        val gate = CompletableDeferred<Unit>()
        val engine = CapturingEngine(VideoFrame(640, 360, dummyJpeg), gate)
        val ctrl = WhoController(engine, g, scope, StubDetector(emptyList()))
        val req = PlayRequest(g.movie)

        ctrl.analyze(req, emptyList(), emptyList(), 42.0)
        assertTrue(ctrl.scanning)
        // Deuxième événement à la même position pendant le scan : ne relance pas
        ctrl.analyze(req, emptyList(), emptyList(), 42.1)
        assertEquals(1, engine.captureCalls)
        gate.complete(Unit)
        assertFalse(ctrl.scanning)

        // Échec de capture : bloqué en auto à la même position, mais retenté sur force=true
        val nullEngine = CapturingEngine(frame = null)
        val ctrl2 = WhoController(nullEngine, g, scope, StubDetector(emptyList()))
        ctrl2.analyze(req, emptyList(), emptyList(), 15.0)
        assertTrue(ctrl2.captureFailed)
        ctrl2.analyze(req, emptyList(), emptyList(), 15.1)
        assertEquals(1, nullEngine.captureCalls)
        ctrl2.analyze(req, emptyList(), emptyList(), 15.1, force = true)
        assertEquals(2, nullEngine.captureCalls)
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
    fun geometrieProjectionOverlayContainEtFormatVieActeur() {
        // 16:9 dans 1280×720 : aucun letterbox
        val r169 = WhoOverlayGeometry.mapFaceToScreen(FaceBox(0.25f, 0.25f, 0.2f, 0.3f), 1920, 1080, 1280f, 720f)
        assertEquals(320f, r169.left, 1f)
        assertEquals(180f, r169.top, 1f)
        assertEquals(256f, r169.width, 1f)
        assertEquals(216f, r169.height, 1f)
        assertFalse(r169.tagAbove)

        // 21:9 (2560×1080) dans 1280×720 : bandes noires haut/bas de 90 px
        val r219 = WhoOverlayGeometry.mapFaceToScreen(FaceBox(0.5f, 0f, 0.1f, 0.2f), 2560, 1080, 1280f, 720f)
        assertEquals(640f, r219.left, 1f)
        assertEquals(90f, r219.top, 1f)

        // Visage bas dans l'image : étiquette au-dessus
        val low = WhoOverlayGeometry.mapFaceToScreen(FaceBox(0.3f, 0.6f, 0.2f, 0.3f), 1280, 720, 1280f, 720f)
        assertTrue(low.tagAbove)

        // Placement centré au pixel près d'une étiquette de taille réelle (et clamp aux bords)
        val (centeredLeft, belowTop) = WhoOverlayGeometry.placeTag(r169, 140f, 44f, 8f, 1280f, 720f)
        assertEquals(320f + 128f - 70f, centeredLeft, 0.5f)
        assertEquals(180f + 216f + 8f, belowTop, 0.5f)
        val (clampedLeft, aboveTop) = WhoOverlayGeometry.placeTag(
            ScreenFaceRect(4f, 520f, 60f, 120f, tagAbove = true),
            180f,
            48f,
            8f,
            1280f,
            720f,
        )
        assertEquals(8f, clampedLeft, 0.5f)
        assertEquals(520f - 48f - 8f, aboveTop, 0.5f)

        Strings.current = Strings.fr
        assertEquals("Né en 1964" to "61 ans", formatActorLife(WhoAiActor(name = "Keanu Reeves", birthday = "1964-09-02", age = 61)))
        assertEquals("1904 – 1976" to "Disparu à 72 ans", formatActorLife(WhoAiActor(name = "Jean Gabin", birthday = "1904-05-17", deathday = "1976-11-15", age = 72)))
        assertNull(formatActorLife(WhoAiActor(name = "Inconnu")))
    }

    @Test
    fun whoOverlayEtPanelComposeInteractifsEtCaptureEcran() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        val base = ScreenGraph(null)
        val capturedRequests = mutableListOf<WhoAiRequest>()
        val aiPlayback = object : PlaybackRepository by DemoPlayback {
            override suspend fun askWhoAi(request: WhoAiRequest): Result<WhoAiAnswer> {
                capturedRequests += request
                return Result.success(
                    WhoAiAnswer(
                        ok = true,
                        intro = "C’est bien Keanu Reeves sur cette scène.",
                        actor = WhoAiActor(id = 6384, name = "Keanu Reeves", note = "Acteur canadien", age = 61, birthday = "1964-09-02"),
                        character = WhoAiCharacter("Neo", "L’Élu"),
                        otherRole = WhoAiOtherRole("John Wick", 2014),
                        trivia = listOf("Tourné en une seule prise."),
                        model = "google/gemini-4-hydrogen",
                    ),
                )
            }
        }
        val g = object : AppGraph by base { override val playback = aiPlayback }
        val engine = CapturingEngine(VideoFrame(640, 360, dummyJpeg))
        val session = PlayerSession(engine, g, AppPreferences(g.settings), scope, PlayRequest(base.movie), lowEnd = false)
        val extras = PlayerExtras(engine, g, scope)
        extras.onLoad(PlayRequest(base.movie)) { emptyList() }
        val detector = StubDetector(
            listOf(
                DetectedRegion(0.16f, 0.18f, 0.16f, 0.34f, upsideDown = false, confidence = 0.88f),
                DetectedRegion(0.45f, 0.22f, 0.15f, 0.32f, upsideDown = true, confidence = 0.79f),
            ),
        )
        val who = WhoController(engine, g, scope, detector)
        who.analyze(PlayRequest(base.movie), listOf("Sci-Fi"), extras.cast, 42.0, force = true)
        val subs = SubtitleTools(engine, g, scope) { LangPrefs(listOf("fr"), null) }
        val openedPersons = mutableListOf<String>()
        val ps = mutableStateOf(engine.state.value)

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) {
                    Box(
                        Modifier
                            .fillMaxSize()
                            .background(Brush.linearGradient(listOf(Color(0xFF0F172A), Color(0xFF1E293B), Color(0xFF090D16)))),
                    ) {
                        WhoVideoOverlay(
                            ps = ps,
                            who = who,
                            panelOpen = true,
                            whoPanelOpen = true,
                            onSelectFace = { who.selectFace(it) },
                        )
                        Box(
                            Modifier
                                .align(Alignment.CenterEnd)
                                .width(360.dp)
                                .fillMaxHeight()
                                .background(Ls.colors.surface.copy(alpha = 0.94f)),
                        ) {
                            WhoPanel(
                                ctx = panelCtx(
                                    session = session,
                                    extras = extras,
                                    subs = subs,
                                    state = ps,
                                    open = {},
                                    close = {},
                                    toast = {},
                                    openPerson = { openedPersons += it },
                                ),
                                who = who,
                            )
                        }
                    }
                }
            }
        }
        waitForIdle()
        // Clic sur le visage #2 directement dans l'overlay vidéo
        onNodeWithContentDescription("Visage 2, voir le détail").assertIsDisplayed().performClick()
        assertEquals(1, who.selectedFace)

        // Sélection retour sur le visage #1 puis « Demander à l'IA » via WhoController + WhoPanel
        onNodeWithContentDescription("Visage 1, voir le détail").performClick()
        assertEquals(0, who.selectedFace)
        who.askAi(PlayRequest(base.movie), 42.0, "fr", extras.cast)
        waitForIdle()
        assertEquals(1, capturedRequests.size)
        assertTrue(capturedRequests.first().image.startsWith("data:image/jpeg;base64,"))
        assertNotNull(capturedRequests.first().face)

        // Capture plein écran Compose de l'overlay + panneau
        val outPath = System.getProperty("who.screenshot.out") ?: "build/who-screens/who-overlay-panel-1280x720.png"
        val file = File(outPath).apply { parentFile?.mkdirs() }
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
        assertTrue(file.length() > 0)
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
                    actor = WhoAiActor(id = 6384, name = "Keanu Reeves", note = "Acteur canadien", age = 61, birthday = "1964-09-02"),
                    character = WhoAiCharacter("Neo", "L’Élu"),
                    otherRole = WhoAiOtherRole("John Wick", 2014),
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
        onNodeWithText("John Wick (2014)").assertIsDisplayed()
        onNodeWithText("Né en 1964").assertIsDisplayed()
        onNodeWithText(PlayerTexts.fr.whoActorPage).assertIsDisplayed().performClick()
        assertEquals(listOf("6384"), openedPersons)

        // Clic direct sur un acteur du casting ouvre aussi sa fiche PersonScreen
        onNodeWithText(firstActor.name).performClick()
        assertEquals(listOf("6384", firstActor.id), openedPersons)
    }
}
