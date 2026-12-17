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
}
