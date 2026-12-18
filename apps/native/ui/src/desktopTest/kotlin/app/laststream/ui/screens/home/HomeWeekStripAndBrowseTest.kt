package app.laststream.ui.screens.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CivilDate
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WeekLane
import app.laststream.core.model.WeekRelease
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.browse.BrowseScreen
import app.laststream.ui.shell.CatalogCache
import app.laststream.ui.shell.LocalCatalogCache
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class HomeWeekStripAndBrowseTest {
    private fun ComposeUiTest.settle(ms: Long = 500) {
        repeat((ms / 50).toInt()) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun sampleRelease(id: Int, title: String, day: CivilDate, lane: WeekLane) = WeekRelease(
        date = day.iso,
        lane = lane,
        title = TitleSummary(id.toString(), if (lane == WeekLane.Series) MediaType.Series else MediaType.Movie, title, year = 2025),
    )

    @Test
    fun weekHelpersFilterLanesAndColors() {
        val mon = CivilDate(2026, 4, 13)
        val tue = CivilDate(2026, 4, 14)
        val days = listOf(
            mon to listOf(sampleRelease(1, "Film A", mon, WeekLane.Cinema)),
            tue to listOf(
                sampleRelease(2, "Film B", tue, WeekLane.Digital),
                sampleRelease(3, "Série C", tue, WeekLane.Series),
            ),
        )
        assertEquals(listOf(WeekLane.Cinema, WeekLane.Digital, WeekLane.Series), availableWeekLanes(days))
        assertEquals(2, filterWeekDays(days, null).size)
        assertEquals(1, filterWeekDays(days, WeekLane.Cinema).size)
        assertEquals(1, filterWeekDays(days, WeekLane.Series).single().second.size)
        assertNotEquals(weekLaneBadgeColor(WeekLane.Cinema), weekLaneBadgeColor(WeekLane.Digital))
        assertNotEquals(weekLaneBadgeColor(WeekLane.Digital), weekLaneBadgeColor(WeekLane.Series))
    }

    @Test
    fun weekStripFiltersExpandsAndNavigates() {
        Strings.current = Strings.fr
        val mon = CivilDate(2026, 4, 13)
        val tue = CivilDate(2026, 4, 14)
        val days = listOf(
            mon to listOf(
                sampleRelease(1, "Ciné 1", mon, WeekLane.Cinema),
                sampleRelease(2, "Ciné 2", mon, WeekLane.Cinema),
                sampleRelease(3, "Ciné 3", mon, WeekLane.Cinema),
                sampleRelease(4, "Ciné 4", mon, WeekLane.Cinema),
                sampleRelease(5, "Ciné 5", mon, WeekLane.Cinema),
            ),
            tue to listOf(sampleRelease(6, "Série X", tue, WeekLane.Series)),
        )
        val nav = FakeNavigator()
        runDesktopComposeUiTest(1440, 520) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalNavigator provides nav) {
                        WeekStrip(days, today = mon, appeared = mutableSetOf("home:week"))
                    }
                }
            }
            settle(500)
            assertTrue(onAllNodes(hasText("+1")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Ciné 5")).fetchSemanticsNodes().isEmpty())

            val outDir = System.getProperty("screens.out")?.let(::File)?.apply { mkdirs() }
            if (outDir != null) {
                val png = File(outDir, "bureau-weekstrip-1440x520.png")
                ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", png)
                assertTrue(png.length() > 0)
            }

            onAllNodes(hasText("+1"))[0].performClick()
            settle(200)
            assertTrue(onAllNodes(hasText("Ciné 5")).fetchSemanticsNodes().isNotEmpty())

            onAllNodes(hasText("Nouvelle série"))[0].performClick()
            settle(200)
            assertTrue(onAllNodes(hasText("Série X")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Ciné 1")).fetchSemanticsNodes().isEmpty())

            onAllNodes(hasText("Calendrier"))[0].performClick()
            settle(200)
            assertTrue(Route.Calendar in nav.history)
        }
    }

    @Test
    fun browseScreenShortcutsNavigateToDiscoveryRoutes() {
        Strings.current = Strings.fr
        val nav = FakeNavigator()
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides ScreenGraph(null),
                        LocalNavigator provides nav,
                        LocalCatalogCache provides CatalogCache(),
                    ) {
                        BrowseScreen(MediaType.Movie)
                    }
                }
            }
            settle(800)
            onAllNodes(hasText("Collections"))[0].performClick()
            settle(200)
            assertTrue(nav.history.any { it is Route.Collections })
        }
    }
}
