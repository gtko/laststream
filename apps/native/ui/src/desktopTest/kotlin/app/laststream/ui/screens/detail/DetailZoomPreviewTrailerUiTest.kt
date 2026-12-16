package app.laststream.ui.screens.detail

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.player.PlayerEvent
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPerf
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private class TrailerCatalog(private val inner: CatalogRepository, private val trailers: List<TrailerVideo>) : CatalogRepository by inner {
    override suspend fun detail(type: MediaType, id: String): TitleDetail {
        val base = inner.detail(type, id)
        return base.copy(trailerYoutubeKey = trailers.firstOrNull()?.key, trailers = trailers)
    }
}

private class TrailerTestGraph(base: DemoGraph, override val catalog: CatalogRepository) : AppGraph by base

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
        until("detail loaded") { hasText("Marquer comme vu") }
        mainClock.advanceTimeBy(600)
        assertTrue(hasText("Marquer comme vu"))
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
        until("detail loaded reduced motion") { hasText("Marquer comme vu") }
        assertTrue(hasText("Marquer comme vu"))
    }

    @Test
    fun detailOpensAndClosesIntegratedTrailerPlayerWithImmediateRelease() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val trailers = listOf(
            TrailerVideo(key = "trailKey001", name = "Bande-annonce VF", type = "Trailer", lang = "fr", official = true),
            TrailerVideo(key = "trailKey002", name = "Teaser VO", type = "Teaser", lang = "en", official = true),
        )
        val engines = mutableListOf<FakePlayerEngine>()
        val base = DemoGraph()
        val graph = TrailerTestGraph(base, TrailerCatalog(base.catalog, trailers))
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
        until("trailer button visible") { hasText("Bande-annonce") }
        onAllNodesWithText("Bande-annonce").onFirst().performClick()
        until("trailer overlay visible") { hasText("Bande-annonce VF") }
        assertEquals(1, engines.size)
        assertEquals("https://www.youtube.com/watch?v=trailKey001", engines.first().loads.first().first)
        assertFalse(engines.first().released)

        onAllNodesWithText("Teaser VO").onFirst().performClick()
        until("second trailer loaded") { engines.size == 2 }
        assertTrue(engines[0].released)
        assertEquals("https://www.youtube.com/watch?v=trailKey002", engines[1].loads.first().first)

        engines[1].mutableEvents.tryEmit(PlayerEvent.Error("codec"))
        until("fallback shown") { hasText("Ouvrir sur YouTube") }

        onAllNodesWithContentDescription("Fermer").onFirst().performClick()
        until("overlay closed") { !hasText("Ouvrir sur YouTube") }
        assertTrue(engines[1].released)
    }

    @Test
    fun cardPreviewDisplaysMetadataSynopsisAndActions() = runDesktopComposeUiTest(1280, 800) {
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
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalPlayerEngineFactory provides { engine }) {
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
        assertTrue(hasText("Le Dernier Cartographe"))
        assertTrue(hasText("2025"))
        assertTrue(hasText("Un voyage en mer"))
        assertTrue(engine.loads.any { it.first == "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })

        onAllNodesWithText("Plus d’infos").onFirst().performClick()
        assertEquals(summary, opened)
        onAllNodesWithText("Bande-annonce").onFirst().performClick()
        assertEquals("dQw4w9WgXcQ", trailerPlayed)
        onAllNodesWithContentDescription("Fermer").onFirst().performClick()
        assertTrue(dismissed)
    }
}
