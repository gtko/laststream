package app.laststream.ui.screens.detail

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DetailCardPreviewControllerTest {
    private val filmA = TitleSummary(id = "101", type = MediaType.Movie, title = "Film A", year = 2025, overview = "Synopsis A")
    private val filmB = TitleSummary(id = "202", type = MediaType.Series, title = "Série B", year = 2024, overview = "Synopsis B")

    @Test
    fun policyRespectsPreferencesAndPerfModes() {
        assertTrue(CardPreviewPolicy.isAllowed(peekVideoOn = true, trailerAutoplay = "", liteMode = false, reducedMotion = false))
        assertTrue(CardPreviewPolicy.isAllowed(peekVideoOn = false, trailerAutoplay = "1", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isAllowed(peekVideoOn = false, trailerAutoplay = "", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isAllowed(peekVideoOn = true, trailerAutoplay = "0", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isAllowed(peekVideoOn = true, trailerAutoplay = "1", liteMode = true, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isAllowed(peekVideoOn = true, trailerAutoplay = "1", liteMode = false, reducedMotion = true))
        assertFalse(CardPreviewPolicy.isAllowed(peekVideoOn = true, trailerAutoplay = "", liteMode = false, reducedMotion = false, kidProfile = true))

        // Parité bureau / TV lite pour l'extrait vidéo dans l'aperçu :
        assertTrue(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = false, ambientOn = true, trailerAutoplay = "", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = false, ambientOn = false, trailerAutoplay = "", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = false, ambientOn = true, trailerAutoplay = "0", liteMode = false, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = false, ambientOn = true, trailerAutoplay = "", liteMode = false, reducedMotion = false, kidProfile = true))
        assertFalse(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = false, ambientOn = true, trailerAutoplay = "", liteMode = true, reducedMotion = false))
        assertTrue(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = true, ambientOn = true, trailerAutoplay = "", liteMode = true, reducedMotion = false))
        assertFalse(CardPreviewPolicy.isTrailerAllowed(peekVideoOn = true, ambientOn = true, trailerAutoplay = "1", liteMode = false, reducedMotion = true))
    }

    @Test
    fun dwellOpensPreviewThenEnrichesAndStartsTrailer() {
        val controller = CardPreviewController()
        assertEquals(CardPreviewState.Hidden, controller.state)

        val pending = assertIs<CardPreviewState.Pending>(controller.onCardEngaged(filmA, nowMs = 1000L, allowed = true))
        assertEquals(1000L + CardPreviewTimings.OPEN_DELAY_MS, pending.openAtMs)
        assertEquals(pending, controller.onCardEngaged(filmA, nowMs = 1200L, allowed = true))

        assertIs<CardPreviewState.Pending>(controller.onTick(1999L))
        val visible = assertIs<CardPreviewState.Visible>(controller.onTick(2000L))
        assertEquals(filmA, visible.title)
        assertFalse(visible.trailerActive)
        assertNull(visible.trailerKey)

        val detail = TitleDetail(
            summary = filmA,
            trailers = listOf(TrailerVideo(key = "dQw4w9WgXcQ", name = "Bande-annonce VF", lang = "fr", official = true)),
        )
        val enriched = assertIs<CardPreviewState.Visible>(controller.onDetailLoaded(detail, "fr"))
        assertEquals("dQw4w9WgXcQ", enriched.trailerKey)
        assertFalse(enriched.trailerActive)

        assertFalse(assertIs<CardPreviewState.Visible>(controller.onTick(2499L)).trailerActive)
        val playing = assertIs<CardPreviewState.Visible>(controller.onTick(2500L))
        assertTrue(playing.trailerActive)

        val paused = assertIs<CardPreviewState.Visible>(controller.onToggleTrailer(false))
        assertFalse(paused.trailerActive)
    }

    @Test
    fun switchingToNeighborUsesShorterSwapDelay() {
        val controller = CardPreviewController()
        controller.onCardEngaged(filmA, nowMs = 0L, allowed = true)
        controller.onTick(CardPreviewTimings.OPEN_DELAY_MS)
        assertIs<CardPreviewState.Visible>(controller.state)

        val swap = assertIs<CardPreviewState.Pending>(controller.onCardEngaged(filmB, nowMs = 1500L, allowed = true))
        assertEquals(1500L + CardPreviewTimings.SWAP_DELAY_MS, swap.openAtMs)
        assertEquals(filmA, swap.previous?.title)

        val next = assertIs<CardPreviewState.Visible>(controller.onTick(1500L + CardPreviewTimings.SWAP_DELAY_MS))
        assertEquals(filmB, next.title)
    }

    @Test
    fun disengageDismissAndDisallowedCancelImmediately() {
        val controller = CardPreviewController()
        controller.onCardEngaged(filmA, nowMs = 0L, allowed = true)
        assertIs<CardPreviewState.Pending>(controller.onCardDisengaged("other"))
        assertEquals(CardPreviewState.Hidden, controller.onCardDisengaged(filmA.id))

        controller.onCardEngaged(filmA, nowMs = 0L, allowed = true)
        controller.onTick(CardPreviewTimings.OPEN_DELAY_MS)
        assertEquals(CardPreviewState.Hidden, controller.onDismiss())

        controller.onCardEngaged(filmA, nowMs = 0L, allowed = true)
        assertEquals(CardPreviewState.Hidden, controller.onCardEngaged(filmA, nowMs = 100L, allowed = false))
    }

    @Test
    fun placePopoverCentersAndClampsWithinViewport() {
        val centered = CardPreviewLayout.placePopover(
            anchorLeft = 500f,
            anchorTop = 300f,
            anchorWidth = 200f,
            anchorHeight = 300f,
            popoverWidth = 420f,
            popoverHeight = 400f,
            viewportWidth = 1440f,
            viewportHeight = 900f,
            margin = 16f,
        )
        assertEquals(390f, centered.x)
        assertEquals(250f, centered.y)

        val clampedTopLeft = CardPreviewLayout.placePopover(
            anchorLeft = 0f,
            anchorTop = 0f,
            anchorWidth = 100f,
            anchorHeight = 100f,
            popoverWidth = 420f,
            popoverHeight = 400f,
            viewportWidth = 1440f,
            viewportHeight = 900f,
            margin = 16f,
        )
        assertEquals(16f, clampedTopLeft.x)
        assertEquals(16f, clampedTopLeft.y)

        val clampedBottomRight = CardPreviewLayout.placePopover(
            anchorLeft = 1300f,
            anchorTop = 750f,
            anchorWidth = 200f,
            anchorHeight = 300f,
            popoverWidth = 420f,
            popoverHeight = 400f,
            viewportWidth = 1440f,
            viewportHeight = 900f,
            margin = 16f,
        )
        assertEquals(1004f, clampedBottomRight.x)
        assertEquals(484f, clampedBottomRight.y)
    }

    @Test
    fun mediaSelectionPrefersDetailBackdropAndLogo() {
        val base = TitleSummary(
            id = "1",
            type = MediaType.Movie,
            title = "Test",
            posterUrl = "https://img/poster.jpg",
            backdropUrl = "https://img/backdrop-summary.jpg",
            logoUrl = "https://img/logo-summary.png",
        )
        val withSummaryOnly = CardPreviewState.Visible(title = base)
        assertEquals("https://img/backdrop-summary.jpg", CardPreviewLayout.backdropUrlFor(withSummaryOnly))
        assertEquals("https://img/logo-summary.png", CardPreviewLayout.logoUrlFor(withSummaryOnly))

        val enriched = withSummaryOnly.copy(
            detail = TitleDetail(
                summary = base.copy(
                    backdropUrl = "https://img/backdrop-detail.jpg",
                    logoUrl = "https://img/logo-detail.png",
                ),
            ),
        )
        assertEquals("https://img/backdrop-detail.jpg", CardPreviewLayout.backdropUrlFor(enriched))
        assertEquals("https://img/logo-detail.png", CardPreviewLayout.logoUrlFor(enriched))

        val posterFallback = CardPreviewState.Visible(
            title = base.copy(backdropUrl = null, logoUrl = null),
        )
        assertEquals("https://img/poster.jpg", CardPreviewLayout.backdropUrlFor(posterFallback))
        assertNull(CardPreviewLayout.logoUrlFor(posterFallback))
    }

    @Test
    fun stageHeightAdaptsToAvailableSpaceAboveHoveredCard() {
        assertEquals(360f, CardPreviewLayout.stageHeight(null, defaultHeight = 360f))
        assertEquals(360f, CardPreviewLayout.stageHeight(120f, defaultHeight = 360f))
        assertEquals(292f, CardPreviewLayout.stageHeight(300f, defaultHeight = 360f))
        assertEquals(592f, CardPreviewLayout.stageHeight(600f, defaultHeight = 360f))
        assertEquals(760f, CardPreviewLayout.stageHeight(900f, defaultHeight = 360f))
        assertEquals(360f, CardPreviewLayout.stageHeight(null, defaultHeight = 500f, maxHeight = 360f))
    }

    @Test
    fun clipStartForStartsAtZeroWhenTrailerIsTooShort() {
        assertEquals(20.0, CardPreviewLayout.clipStartFor(20.0, null))
        assertEquals(20.0, CardPreviewLayout.clipStartFor(20.0, 45.0))
        assertEquals(0.0, CardPreviewLayout.clipStartFor(20.0, 30.0))
        assertEquals(0.0, CardPreviewLayout.clipStartFor(20.0, 20.0))
        assertEquals(0.0, CardPreviewLayout.clipStartFor(0.0, 60.0))
    }
}
