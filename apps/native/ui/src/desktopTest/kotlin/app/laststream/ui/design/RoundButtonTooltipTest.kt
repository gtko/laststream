package app.laststream.ui.design

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class RoundButtonTooltipTest {
    @Test
    fun positionProviderPlacesAboveCentersAndFlipsBelowTopEdge() {
        val provider = RoundButtonTooltipPositionProvider(gapPx = 8)
        val win = IntSize(1280, 720)
        val tip = IntSize(100, 28)

        val above = provider.calculatePosition(IntRect(500, 400, 548, 448), win, LayoutDirection.Ltr, tip)
        assertEquals(474, above.x)
        assertEquals(364, above.y)

        val flippedBelow = provider.calculatePosition(IntRect(1200, 16, 1236, 52), win, LayoutDirection.Ltr, tip)
        assertEquals(1168, flippedBelow.x)
        assertEquals(60, flippedBelow.y)

        val clampedRight = provider.calculatePosition(IntRect(1230, 300, 1274, 344), win, LayoutDirection.Ltr, tip)
        assertEquals(1172, clampedRight.x)

        val tiny = provider.calculatePosition(IntRect(10, 10, 40, 40), IntSize(80, 60), LayoutDirection.Ltr, tip)
        assertEquals(0, tiny.x)
    }

    @Test
    fun desktopHoverShowsTooltipAndExitHidesIt() = runDesktopComposeUiTest(800, 600) {
        setContent {
            LsTheme(LsDevice.Desktop) {
                Box(Modifier.fillMaxSize()) {
                    LsRoundButton(LsIcons.Share, {}, "Partager", Modifier.align(Alignment.Center))
                }
            }
        }
        assertTrue(onAllNodesWithText("Partager").fetchSemanticsNodes().isEmpty())
        onNodeWithContentDescription("Partager").performMouseInput {
            enter(center)
            moveTo(center)
        }
        waitForIdle()
        onNodeWithText("Partager").assertExists()

        onNodeWithContentDescription("Partager").performMouseInput { exit() }
        waitForIdle()
        assertTrue(onAllNodesWithText("Partager").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun tvAndMobileDoNotShowTooltipOnHover() = runDesktopComposeUiTest(500, 700) {
        setContent {
            LsTheme(LsDevice.Tv) {
                Box(Modifier.fillMaxSize().padding(40.dp)) {
                    LsRoundButton(LsIcons.Share, {}, "Partager TV", Modifier.align(Alignment.Center))
                }
            }
        }
        onNodeWithContentDescription("Partager TV").performMouseInput {
            enter(center)
            moveTo(center)
        }
        waitForIdle()
        assertTrue(onAllNodesWithText("Partager TV").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun mobileLayoutDoesNotShowTooltipOnHover() = runDesktopComposeUiTest(500, 700) {
        setContent {
            LsTheme(LsDevice.Phone) {
                Box(Modifier.fillMaxSize().padding(40.dp)) {
                    LsRoundButton(LsIcons.Share, {}, "Partager Mobile", Modifier.align(Alignment.Center))
                }
            }
        }
        onNodeWithContentDescription("Partager Mobile").performMouseInput {
            enter(center)
            moveTo(center)
        }
        waitForIdle()
        assertTrue(onAllNodesWithText("Partager Mobile").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun blankLabelDoesNotOpenTooltipOnDesktop() = runDesktopComposeUiTest(600, 400) {
        setContent {
            LsTheme(LsDevice.Desktop) {
                Box(Modifier.fillMaxSize()) {
                    LsRoundButton(LsIcons.Share, {}, "", Modifier.align(Alignment.Center))
                }
            }
        }
        onRoot().performMouseInput {
            enter(center)
            moveTo(center)
        }
        waitForIdle()
        assertTrue(onAllNodesWithText("").fetchSemanticsNodes().isEmpty())
    }
}
