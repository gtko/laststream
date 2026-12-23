package app.laststream.ui.screens.detail

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerStream
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.TrailerStreamResolver
import app.laststream.player.PlayerEvent
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPerf
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.shell.rememberFocusMemory
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class TrailerCatalog(private val inner: CatalogRepository, private val trailers: List<TrailerVideo>) : CatalogRepository by inner {
    override suspend fun detail(type: MediaType, id: String): TitleDetail {
        val base = inner.detail(type, id)
        return base.copy(trailerYoutubeKey = trailers.firstOrNull()?.key, trailers = trailers)
    }
}

private class FakeTrailerResolver(
    private val map: Map<String, TrailerStream?>,
) : TrailerStreamResolver {
    override suspend fun resolve(youtubeKey: String, lowEnd: Boolean): TrailerStream? = map[youtubeKey]
}

private class TrailerTestGraph(
    base: DemoGraph,
    override val catalog: CatalogRepository,
    override val trailers: TrailerStreamResolver,
) : AppGraph by base

@OptIn(ExperimentalTestApi::class)
class DetailZoomPreviewTrailerUiTest {
    private fun ComposeUiTest.until(label: String, timeoutMs: Int = 5000, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < timeoutMs) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String) = onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun detailOpensWithOriginAndSupportsReducedMotion() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val origin = Rect(80f, 120f, 280f, 420f)
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalLsPerf provides LsPerf(reducedMotion = false),
                    LocalAppGraph provides DemoGraph(),
                    LocalNavigator provides FakeNavigator(),
                ) {
                    DetailScreen(MediaType.Movie, "457", origin = origin)
                }
            }
        }
        until("detail loaded") { onAllNodesWithContentDescription("Plus d’actions").fetchSemanticsNodes().isNotEmpty() }
        mainClock.advanceTimeBy(600)
        assertTrue(onAllNodesWithContentDescription("Plus d’actions").fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun detailOpensInstantlyWithReducedMotion() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val origin = Rect(80f, 120f, 280f, 420f)
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalLsPerf provides LsPerf(reducedMotion = true),
                    LocalAppGraph provides DemoGraph(),
                    LocalNavigator provides FakeNavigator(),
                ) {
                    DetailScreen(MediaType.Movie, "457", origin = origin)
                }
            }
        }
        until("detail loaded reduced motion") { onAllNodesWithContentDescription("Plus d’actions").fetchSemanticsNodes().isNotEmpty() }
        assertTrue(onAllNodesWithContentDescription("Plus d’actions").fetchSemanticsNodes().isNotEmpty())
    }

    @Test
    fun detailResolvesDirectStreamFailsOverAndReleasesImmediately() = runDesktopComposeUiTest(1440, 900) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val trailers = listOf(
            TrailerVideo(key = "trailKey001", name = "Bande-annonce VF", type = "Trailer", lang = "fr", official = true),
            TrailerVideo(key = "trailKey002", name = "Teaser VO", type = "Teaser", lang = "en", official = true),
        )
        val resolver = FakeTrailerResolver(
            mapOf(
                "trailKey001" to TrailerStream("https://cdn.example/trail1.mp4", "https://cdn.example/trail1.m4a", mapOf("User-Agent" to "IosUA")),
                "trailKey002" to TrailerStream("https://cdn.example/trail2.mp4", "https://cdn.example/trail2.m4a", mapOf("User-Agent" to "IosUA")),
            ),
        )
        val engines = mutableListOf<FakePlayerEngine>()
        val base = DemoGraph()
        val graph = TrailerTestGraph(base, TrailerCatalog(base.catalog, trailers), resolver)
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalNavigator provides FakeNavigator(),
                    LocalPlayerEngineFactory provides { FakePlayerEngine().also { engines += it } },
                ) {
                    DetailScreen(MediaType.Movie, "457")
                }
            }
        }
        until("overflow button visible") { onAllNodesWithContentDescription("Plus d’actions").fetchSemanticsNodes().isNotEmpty() }
        onAllNodesWithContentDescription("Plus d’actions").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("trailer menu item visible") { onAllNodesWithText("Bande-annonce").fetchSemanticsNodes().isNotEmpty() }
        onAllNodesWithText("Bande-annonce").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("trailer overlay visible") { hasText("Bande-annonce VF") && engines.isNotEmpty() && engines.first().loads.isNotEmpty() }
        assertEquals(1, engines.size)
        assertEquals("https://cdn.example/trail1.mp4", engines.first().loads.first().first)
        assertEquals("https://cdn.example/trail1.m4a", engines.first().loads.first().second.audioUrl)
        assertEquals("IosUA", engines.first().loads.first().second.headers["User-Agent"])
        assertFalse(engines.first().released)

        System.getProperty("screens.out")?.let { dir ->
            val file = File(dir, "trailer-overlay-1440x900.png").apply { parentFile?.mkdirs() }
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
        }

        // Échec sur candidate 1 -> bascule automatiquement sur candidate 2 et libère le moteur 1.
        engines[0].mutableEvents.tryEmit(PlayerEvent.Error("codec"))
        until("auto failover to second trailer") { engines.size == 2 && engines[1].loads.isNotEmpty() }
        assertTrue(engines[0].released)
        assertEquals("https://cdn.example/trail2.mp4", engines[1].loads.first().first)

        // Toutes les candidates échouent -> repli propre « Ouvrir sur YouTube ».
        engines[1].mutableEvents.tryEmit(PlayerEvent.Error("codec"))
        until("fallback shown") { hasText("Ouvrir sur YouTube") }

        onAllNodesWithContentDescription("Fermer").onFirst().performClick()
        until("overlay closed") { !hasText("Ouvrir sur YouTube") }
        assertTrue(engines[1].released)
    }

    @Test
    fun cardPreviewResolvesMutedVideoStreamAndDisplaysMetadataActions() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var opened: TitleSummary? = null
        var trailerPlayed: String? = null
        var dismissed = false
        val summary = TitleSummary(
            id = "457",
            type = MediaType.Movie,
            title = "Le Dernier Cartographe",
            year = 2025,
            rating = 8.4,
            overview = "Un voyage en mer vers une île disparue.",
        )
        val previewState = CardPreviewState.Visible(
            title = summary,
            detail = TitleDetail(summary = summary, genres = listOf("Aventure", "Drame"), runtimeMin = 128),
            trailerKey = "dQw4w9WgXcQ",
            trailerActive = true,
        )
        val engine = FakePlayerEngine()
        val base = DemoGraph()
        val graph = TrailerTestGraph(
            base,
            base.catalog,
            FakeTrailerResolver(mapOf("dQw4w9WgXcQ" to TrailerStream("https://cdn.example/peek.mp4", "https://cdn.example/peek.m4a"))),
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalPlayerEngineFactory provides { engine },
                ) {
                    CardPreview(
                        state = previewState,
                        onOpen = { opened = it },
                        onPlayTrailer = { trailerPlayed = it },
                        onDismiss = { dismissed = true },
                    )
                }
            }
        }
        until("muted preview stream loaded") { engine.loads.isNotEmpty() }
        assertTrue(hasText("Le Dernier Cartographe"))
        assertTrue(hasText("Excellent"))
        assertTrue(hasText("2025"))
        assertTrue(hasText("Un voyage en mer"))
        assertEquals("https://cdn.example/peek.mp4", engine.loads.first().first)
        assertEquals("https://cdn.example/peek.m4a", engine.loads.first().second.audioUrl)
        assertTrue(engine.state.value.muted)
        assertEquals(CardPreviewTimings.CLIP_START_SEC, engine.loads.first().second.startSec)

        // Bascule Muet/Son inline sans recharger le flux.
        onAllNodesWithContentDescription("Activer le son").onFirst().performClick()
        until("preview trailer unmuted") { !engine.state.value.muted }
        assertEquals(1, engine.loads.size)
        onAllNodesWithContentDescription("Couper le son").onFirst().performClick()
        until("preview trailer muted") { engine.state.value.muted }

        // Bascule Ma liste (Bookmark).
        onAllNodesWithContentDescription("Ajouter à ma liste").onFirst().performClick()
        until("added to my list") {
            graph.library.myList.value.any { it.id == "457" } &&
                onAllNodesWithContentDescription("✓ Dans ma liste").fetchSemanticsNodes().isNotEmpty()
        }
        onAllNodesWithContentDescription("✓ Dans ma liste").onFirst().performClick()
        until("removed from my list") {
            graph.library.myList.value.none { it.id == "457" } &&
                onAllNodesWithContentDescription("Ajouter à ma liste").fetchSemanticsNodes().isNotEmpty()
        }

        onAllNodesWithContentDescription("Lire").onFirst().performMouseInput {
            enter(center)
            moveTo(center)
        }
        until("play tooltip shown") { onAllNodesWithText("Lire").fetchSemanticsNodes().isNotEmpty() }
        onAllNodesWithContentDescription("Lire").onFirst().performMouseInput { exit() }

        onAllNodesWithContentDescription("Plus d’infos").onFirst().performClick()
        assertEquals(summary, opened)
        assertNull(trailerPlayed)
        onAllNodesWithContentDescription("Fermer").onFirst().performClick()
        assertTrue(dismissed)
    }

    @Test
    fun cardPreviewOverlayHostOpensOnFocusEnrichesPlaysAndDismissesOnBack() = runDesktopComposeUiTest(1440, 900) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val trailers = listOf(TrailerVideo(key = "peekKey0001", name = "Bande-annonce VF", type = "Trailer", lang = "fr", official = true))
        val resolver = FakeTrailerResolver(mapOf("peekKey0001" to TrailerStream("https://cdn.example/row-peek.mp4", "https://cdn.example/row-peek.m4a")))
        val base = DemoGraph()
        val graph = TrailerTestGraph(base, TrailerCatalog(base.catalog, trailers), resolver)
        val engines = mutableListOf<FakePlayerEngine>()
        var opened: TitleSummary? = null
        val row = app.laststream.core.model.HomeRow(
            id = "trending",
            title = "Tendances",
            items = listOf(
                TitleSummary("457", MediaType.Movie, "Le Dernier Cartographe", year = 2025, rating = 8.4, overview = "Un voyage en mer vers une île disparue."),
                TitleSummary("458", MediaType.Series, "L'Archipel", year = 2024, rating = 7.9, overview = "Une série mystérieuse."),
            ),
            style = app.laststream.core.model.RowStyle.Posters,
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalNavigator provides FakeNavigator(),
                    LocalPlayerEngineFactory provides { FakePlayerEngine().also { engines += it } },
                ) {
                    CardPreviewOverlayHost(onOpen = { opened = it }) {
                        val memory = rememberFocusMemory()
                        Box(Modifier.fillMaxSize()) {
                            TitleRow(row, memory, onOpen = { opened = it })
                        }
                    }
                }
            }
        }
        // Focus sur la première carte par Tab / flèche -> attente OPEN_DELAY_MS -> aperçu affiché + bande-annonce chargée.
        onRoot().performKeyInput { pressKey(Key.Tab) }
        mainClock.advanceTimeBy(CardPreviewTimings.OPEN_DELAY_MS + 100L)
        until("preview card visible") { onAllNodesWithContentDescription("Plus d’infos").fetchSemanticsNodes().isNotEmpty() }
        mainClock.advanceTimeBy(CardPreviewTimings.TRAILER_DELAY_MS + 200L)
        until("preview trailer loaded") { engines.isNotEmpty() && engines.first().loads.isNotEmpty() }
        assertEquals("https://cdn.example/row-peek.mp4", engines.first().loads.first().first)

        System.getProperty("screens.out")?.let { dir ->
            val file = File(dir, "preview-overlay-1440x900.png").apply { parentFile?.mkdirs() }
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
        }

        // Échap coupe immédiatement l'aperçu et libère le moteur.
        onRoot().performKeyInput { pressKey(Key.Escape) }
        until("preview dismissed") { onAllNodesWithContentDescription("Plus d’infos").fetchSemanticsNodes().isEmpty() }
        assertTrue(engines.first().released)
        assertNull(opened)
    }

    @Test
    fun tvPeekStageRendersCinemaStageWithoutButtons() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var opened: TitleSummary? = null
        var trailerPlayed: String? = null
        var dismissed = false
        val summary = TitleSummary(
            id = "458",
            type = MediaType.Series,
            title = "L'Archipel",
            year = 2024,
            rating = 7.9,
            overview = "Une série mystérieuse sur un archipel oublié.",
        )
        val previewState = CardPreviewState.Visible(
            title = summary,
            detail = TitleDetail(summary = summary, genres = listOf("Thriller", "Mystère"), runtimeMin = 52),
            trailerKey = "dQw4w9WgXcQ",
            trailerActive = true,
        )
        val engine = FakePlayerEngine()
        val base = DemoGraph()
        val graph = TrailerTestGraph(
            base,
            base.catalog,
            FakeTrailerResolver(mapOf("dQw4w9WgXcQ" to TrailerStream("https://cdn.example/tv-peek.mp4", null))),
        )
        setContent {
            LsTheme(LsDevice.Tv) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalPlayerEngineFactory provides { engine },
                ) {
                    CardPreview(
                        state = previewState,
                        onOpen = { opened = it },
                        onPlayTrailer = { trailerPlayed = it },
                        onDismiss = { dismissed = true },
                    )
                }
            }
        }
        mainClock.advanceTimeBy(400)
        until("tv peek stream loaded") { engine.loads.isNotEmpty() }
        assertTrue(hasText("L'Archipel"))
        assertTrue(hasText("7,9"))
        assertTrue(hasText("Très bien"))
        assertTrue(hasText("Série"))
        assertTrue(hasText("Une série mystérieuse"))

        System.getProperty("screens.out")?.let { dir ->
            val file = File(dir, "tv-peek-1280x720.png").apply { parentFile?.mkdirs() }
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
        }

        // Télécommande : aucun bouton dans l'aperçu (OK sur la carte ouvre la fiche), l'extrait reste muet.
        listOf("Plus d’infos", "Activer le son", "Fermer", "Lecture").forEach { onAllNodesWithContentDescription(it).assertCountEquals(0) }
        assertTrue(engine.state.value.muted)
        assertNull(opened)
        assertNull(trailerPlayed)
        assertFalse(dismissed)
    }

    @Test
    fun shortStageHidesOverviewAndSoundButtonOpensTrailerOverlayWhenInactive() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var trailerPlayed: String? = null
        val summary = TitleSummary(
            id = "460",
            type = MediaType.Movie,
            title = "Court aperçu",
            year = 2025,
            rating = 8.0,
            overview = "Ce résumé ne doit pas apparaître sous 380 dp.",
        )
        val previewState = CardPreviewState.Visible(
            title = summary,
            trailerKey = "dQw4w9WgXcQ",
            trailerActive = false,
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides DemoGraph()) {
                    CardPreview(
                        state = previewState,
                        stageHeight = 300.dp,
                        onOpen = {},
                        onPlayTrailer = { trailerPlayed = it },
                        onDismiss = {},
                    )
                }
            }
        }
        mainClock.advanceTimeBy(400)
        assertTrue(hasText("Court aperçu"))
        assertFalse(hasText("Ce résumé ne doit pas apparaître"))
        onNodeWithContentDescription("Bande-annonce").performClick()
        assertEquals("dQw4w9WgXcQ", trailerPlayed)
    }

    @Test
    fun trailerPreviewMountsBeforeFirstFrameUsesZeroStartOnShortTeaserAndRecoversOnError() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var trailerOpened: String? = null
        val summary = TitleSummary(id = "461", type = MediaType.Movie, title = "Teaser court", year = 2025)
        val previewState = CardPreviewState.Visible(title = summary, trailerKey = "shortKey01", trailerActive = true)
        val engine = FakePlayerEngine().apply {
            onLoad = { it.copy(started = false, paused = false, durationSec = 20.0) }
        }
        val base = DemoGraph()
        val graph = TrailerTestGraph(
            base,
            base.catalog,
            FakeTrailerResolver(mapOf("shortKey01" to TrailerStream("https://cdn.example/short.mp4", durationSec = 20.0))),
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalPlayerEngineFactory provides { engine },
                ) {
                    CardPreview(previewState, onOpen = {}, onPlayTrailer = { trailerOpened = it }, onDismiss = {})
                }
            }
        }
        until("short teaser loaded") { engine.loads.isNotEmpty() }
        // Teaser de 20 s : commence à 0.0 (et pas 20.0), et la surface vidéo est déjà montée avant started = true.
        assertEquals(0.0, engine.loads.first().second.startSec)
        engine.mutableState.value = engine.mutableState.value.copy(started = true)
        mainClock.advanceTimeBy(400)
        // Erreur de lecture -> bascule le bouton vers l'ouverture plein écran avec repli YouTube.
        engine.mutableEvents.tryEmit(PlayerEvent.Error("decode"))
        until("fallback to trailer overlay button") {
            onAllNodesWithContentDescription("Bande-annonce").fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Bande-annonce").performClick()
        assertEquals("shortKey01", trailerOpened)
    }

    @Test
    fun trailerPreviewFallsBackCleanlyWhenStreamResolutionReturnsNull() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("en")
        mainClock.autoAdvance = false
        val summary = TitleSummary(
            id = "462",
            type = MediaType.Movie,
            title = "No Stream",
            year = 2025,
            logoUrl = "https://cdn.example/logo.png",
        )
        val previewState = CardPreviewState.Visible(title = summary, trailerKey = "missingKey1", trailerActive = true)
        val base = DemoGraph()
        val graph = TrailerTestGraph(base, base.catalog, FakeTrailerResolver(emptyMap()))
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalPlayerEngineFactory provides { FakePlayerEngine() },
                ) {
                    CardPreview(previewState, onOpen = {}, onPlayTrailer = {}, onDismiss = {})
                }
            }
        }
        until("unresolved stream falls back to trailer action") {
            onAllNodesWithContentDescription("Trailer").fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun tabletCompactHoverCardRendersAndSupportsActions() = runDesktopComposeUiTest(800, 900) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var opened: TitleSummary? = null
        val summary = TitleSummary(id = "459", type = MediaType.Movie, title = "Dune", year = 2021, rating = 8.1)
        val previewState = CardPreviewState.Visible(title = summary)
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides DemoGraph()) {
                    CardPreview(previewState, onOpen = { opened = it }, onPlayTrailer = {}, onDismiss = {})
                }
            }
        }
        mainClock.advanceTimeBy(400)
        assertTrue(hasText("Dune"))
        assertTrue(hasText("8,1"))
        onAllNodesWithContentDescription(Strings.current.play).onFirst().performClick()
        assertEquals(summary, opened)
    }
}
