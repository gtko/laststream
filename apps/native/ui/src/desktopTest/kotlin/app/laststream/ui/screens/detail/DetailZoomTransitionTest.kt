package app.laststream.ui.screens.detail

import androidx.compose.ui.geometry.Rect
import app.laststream.core.model.MediaType
import app.laststream.ui.design.CardOriginTracker
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.StackNavigator
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DetailZoomTransitionTest {
    @Test
    fun geometryComputesScalePivotAndOffsetsFromOrigin() {
        val origin = Rect(left = 100f, top = 200f, right = 300f, bottom = 500f)
        val g = DetailZoomMath.geometry(origin, containerWidth = 1000f, containerHeight = 1000f)
        assertEquals(0.3f, g.initialScale, 0.001f)
        assertEquals(0.2f, g.pivotX, 0.001f)
        assertEquals(0.35f, g.pivotY, 0.001f)
        assertEquals(-300f, g.startOffsetX, 0.001f)
        assertEquals(-150f, g.startOffsetY, 0.001f)
    }

    @Test
    fun geometryFallsBackWhenOriginMissingOrContainerEmpty() {
        val gNull = DetailZoomMath.geometry(null, 1280f, 720f)
        assertEquals(DetailZoomSpec.FALLBACK_SCALE, gNull.initialScale)
        assertEquals(0.5f, gNull.pivotX)
        assertEquals(0.5f, gNull.pivotY)
        assertEquals(DetailZoomSpec.FALLBACK_OFFSET_Y, gNull.startOffsetY)

        val gEmpty = DetailZoomMath.geometry(Rect.Zero, 1280f, 720f)
        assertEquals(DetailZoomSpec.FALLBACK_SCALE, gEmpty.initialScale)

        val gNoContainer = DetailZoomMath.geometry(Rect(0f, 0f, 100f, 100f), 0f, 720f)
        assertEquals(DetailZoomSpec.FALLBACK_SCALE, gNoContainer.initialScale)
    }

    @Test
    fun geometryClampsTinyAndHugeOrigins() {
        val tiny = DetailZoomMath.geometry(Rect(10f, 10f, 20f, 20f), 2000f, 2000f)
        assertEquals(DetailZoomSpec.MIN_SCALE, tiny.initialScale)

        val huge = DetailZoomMath.geometry(Rect(-50f, -50f, 2500f, 2500f), 1000f, 1000f)
        assertEquals(DetailZoomSpec.MAX_SCALE, huge.initialScale)
        assertTrue(huge.pivotX in 0f..1f)
        assertTrue(huge.pivotY in 0f..1f)
    }

    @Test
    fun interpolateProgressesFromOriginToFullScreen() {
        val g = DetailZoomGeometry(initialScale = 0.4f, pivotX = 0.25f, pivotY = 0.5f, startOffsetX = -200f, startOffsetY = 100f)
        val start = DetailZoomMath.interpolate(g, 0f)
        assertEquals(0.4f, start.scale, 0.001f)
        assertEquals(-200f, start.translationX, 0.001f)
        assertEquals(100f, start.translationY, 0.001f)
        assertEquals(0f, start.alpha, 0.001f)

        val mid = DetailZoomMath.interpolate(g, 0.5f)
        assertEquals(0.7f, mid.scale, 0.001f)
        assertEquals(-100f, mid.translationX, 0.001f)
        assertEquals(50f, mid.translationY, 0.001f)
        assertEquals(1f, mid.alpha, 0.001f)

        val end = DetailZoomMath.interpolate(g, 1f)
        assertEquals(1f, end.scale, 0.001f)
        assertEquals(0f, end.translationX, 0.001f)
        assertEquals(0f, end.translationY, 0.001f)
        assertEquals(1f, end.alpha, 0.001f)
    }

    @Test
    fun interpolateReducedMotionSnapsImmediately() {
        val g = DetailZoomGeometry(initialScale = 0.3f, pivotX = 0.1f, pivotY = 0.2f, startOffsetX = -400f, startOffsetY = -200f)
        val frame = DetailZoomMath.interpolate(g, 0f, reducedMotion = true)
        assertEquals(1f, frame.scale)
        assertEquals(0f, frame.translationX)
        assertEquals(0f, frame.translationY)
        assertEquals(1f, frame.alpha)
    }

    @Test
    fun cardOriginTrackerRecordsAndConsumesOnce() {
        val tracker = CardOriginTracker()
        assertNull(tracker.consume())
        tracker.record(Rect.Zero)
        assertNull(tracker.lastActivatedBounds)

        val rect = Rect(20f, 40f, 220f, 340f)
        tracker.record(rect)
        assertEquals(rect, tracker.lastActivatedBounds)
        assertEquals(rect, tracker.consume())
        assertNull(tracker.consume())
    }

    @Test
    fun stackNavigatorAttachesOriginOnlyToDetailRoutes() {
        val tracker = CardOriginTracker()
        val nav = StackNavigator(consumeOrigin = { tracker.consume() })
        val rect = Rect(50f, 60f, 250f, 360f)

        tracker.record(rect)
        nav.go(Route.Search)
        assertNull(nav.top.origin)
        assertEquals(rect, tracker.lastActivatedBounds)

        nav.go(Route.Detail(MediaType.Movie, "457"))
        assertEquals(rect, nav.top.origin)
        assertNull(tracker.lastActivatedBounds)
    }
}
