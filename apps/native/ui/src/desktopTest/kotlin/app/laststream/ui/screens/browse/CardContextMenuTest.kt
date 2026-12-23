package app.laststream.ui.screens.browse

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.RowStyle
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.SourceRepository
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.shell.rememberFocusMemory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class CardContextMenuTest {
    private val sampleMovie = TitleSummary(
        id = "550",
        type = MediaType.Movie,
        title = "Fight Club",
        year = 1999,
        rating = 8.4,
        overview = "Un club secret.",
    )
    private val sampleSeries = TitleSummary(
        id = "1399",
        type = MediaType.Series,
        title = "Game of Thrones",
        year = 2011,
        rating = 8.9,
        progress = 0.45f,
        resumeSeason = 2,
        resumeEpisode = 4,
        resumePositionSec = 600.0,
    )

    private fun ComposeUiTest.settle(ms: Long = 350) {
        repeat((ms / 50).toInt().coerceAtLeast(1)) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun ComposeUiTest.hasText(text: String) =
        onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun cardContextLogicBuildsExpectedActionsForMovieSeriesAndKid() {
        assertEquals("movie:550", CardContextLogic.titleKey(sampleMovie))
        assertEquals("tv:1399", CardContextLogic.titleKey(sampleSeries))
        assertEquals("https://app.laststream.app/#/movie/550", CardContextLogic.shareUrl(sampleMovie))
        assertEquals("https://app.laststream.app/#/tv/1399", CardContextLogic.shareUrl(sampleSeries))
        assertFalse(CardContextLogic.hasResume(CardContextTarget(sampleMovie)))
        assertTrue(CardContextLogic.hasResume(CardContextTarget(sampleSeries)))

        val movieActions = CardContextLogic.buildActions(
            CardContextTarget(sampleMovie, rowTitle = "Tendances"),
            CardContextFlags(inMyList = false, watched = false, hidden = false, kidProfile = false, canDownload = true),
            en = false,
        )
        val ids = movieActions.map { it.id }
        assertTrue(CardContextActionId.Play in ids)
        assertTrue(CardContextActionId.ToggleMyList in ids)
        assertTrue(CardContextActionId.ToggleWatched in ids)
        assertTrue(CardContextActionId.Download in ids)
        assertTrue(CardContextActionId.Share in ids)
        assertTrue(CardContextActionId.WhyThisTitle in ids)
        assertTrue(CardContextActionId.WatchWith in ids)
        assertTrue(CardContextActionId.ToggleHidden in ids)
        assertFalse(CardContextActionId.RemoveFromContinue in ids)

        val seriesContinue = CardContextLogic.buildActions(
            CardContextTarget(sampleSeries, inContinue = true),
            CardContextFlags(inMyList = true, watched = true, hidden = true, kidProfile = false, canDownload = false),
            en = true,
        )
        val seriesIds = seriesContinue.map { it.id }
        assertTrue(CardContextActionId.Resume in seriesIds)
        assertTrue(CardContextActionId.Restart in seriesIds)
        assertTrue(CardContextActionId.RemoveFromContinue in seriesIds)
        assertFalse(CardContextActionId.Download in seriesIds)
        assertEquals("Remove from My List", seriesContinue.first { it.id == CardContextActionId.ToggleMyList }.label)
        assertEquals("Mark series unwatched", seriesContinue.first { it.id == CardContextActionId.ToggleWatched }.label)
        assertEquals("Show this title again", seriesContinue.first { it.id == CardContextActionId.ToggleHidden }.label)

        val kidActions = CardContextLogic.buildActions(
            CardContextTarget(sampleMovie),
            CardContextFlags(kidProfile = true),
            en = false,
        ).map { it.id }
        assertFalse(CardContextActionId.Download in kidActions)
        assertFalse(CardContextActionId.Share in kidActions)
        assertFalse(CardContextActionId.WatchWith in kidActions)
        assertFalse(CardContextActionId.ToggleHidden in kidActions)
        assertTrue(CardContextActionId.WhyThisTitle in kidActions)
    }

    @Test
    fun whyThisTitleAndHostTransitionsWorkInFrAndEn() {
        val whyFr = CardContextLogic.whyThisTitle(CardContextTarget(sampleSeries, inContinue = true, rowTitle = "Reprendre"), en = false)
        assertEquals("Game of Thrones", whyFr.title)
        assertTrue(whyFr.reasons.any { it.contains("Reprendre") })
        assertTrue(whyFr.reasons.any { it.contains("Série") })
        assertTrue(whyFr.reasons.any { it.contains("8,9") })
        assertTrue(whyFr.reasons.any { it.contains("entamée") })

        val whyEn = CardContextLogic.whyThisTitle(CardContextTarget(sampleMovie, rowTitle = "Trending"), en = true)
        assertTrue(whyEn.reasons.any { it.contains("Trending") })
        assertTrue(whyEn.reasons.any { it.contains("Movie") })

        val host = CardContextHost()
        assertNull(host.target.value)
        host.open(sampleMovie, inContinue = false, rowTitle = "Tendances")
        assertNotNull(host.target.value)
        host.showWhy(whyFr)
        assertNull(host.target.value)
        assertEquals(whyFr, host.why.value)
        host.dismiss()
        assertNull(host.target.value)
        assertNull(host.why.value)
    }

    @Test
    fun contextMenuOpensViaMenuKeyAndExecutesAllActions() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val base = DemoGraph()
        val sourceRepo = object : SourceRepository {
            override suspend fun streams(request: PlayRequest): List<StreamSource> =
                if (request.title.id == "550") {
                    listOf(StreamSource("s1", "1080p", "https://cdn.example/video.mp4", "demo"))
                } else {
                    emptyList()
                }
        }
        val graph = object : AppGraph by base { override val sources: SourceRepository = sourceRepo }
        val nav = FakeNavigator()
        val hiddenEvents = mutableListOf<Pair<String, Boolean>>()
        val row = HomeRow("continue", "Reprendre", listOf(sampleMovie, sampleSeries), RowStyle.Continue)
        var capturedHost: CardContextHost? = null

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides nav) {
                    CardContextOverlayHost(onHiddenChanged = { t, h -> hiddenEvents += t.id to h }) {
                        capturedHost = LocalCardContextHost.current
                        Box(Modifier.fillMaxSize()) {
                            TitleRow(row, rememberFocusMemory(), onOpen = {})
                        }
                    }
                }
            }
        }
        settle(300)

        // Focus sur la première carte puis touche Menu -> ouvre le menu contextuel.
        onRoot().performKeyInput { pressKey(Key.Tab); pressKey(Key.Menu) }
        settle(400)
        assertTrue(hasText("Pourquoi ce titre ?"))

        // Pourquoi ce titre ? -> ouvre la boîte d'explication puis la ferme.
        onAllNodesWithText("Pourquoi ce titre ?").onFirst().performClick()
        settle(400)
        assertTrue(hasText("Pourquoi « Fight Club » ?"))
        onAllNodesWithText("Fermer").onFirst().performClick()
        settle(400)

        val host = requireNotNull(capturedHost)
        fun reopen() {
            host.open(sampleMovie, inContinue = true, rowTitle = "Reprendre")
            settle(400)
        }

        // Ajouter à Ma liste.
        reopen()
        onAllNodesWithText("Ajouter à Ma liste").onFirst().performClick()
        settle(400)

        // Marquer vu.
        reopen()
        onAllNodesWithText("Marquer vu").onFirst().performClick()
        settle(400)

        // Télécharger.
        reopen()
        onAllNodesWithText("Télécharger").onFirst().performClick()
        settle(400)

        // Partager.
        reopen()
        onAllNodesWithText("Partager").onFirst().performClick()
        settle(400)

        // Masquer ce titre.
        reopen()
        onAllNodesWithText("Masquer ce titre").onFirst().performClick()
        settle(400)
        assertTrue(hiddenEvents.any { it.first == "550" && it.second })

        // Regarder avec… (navigue vers Ensemble).
        reopen()
        onAllNodesWithText("Regarder avec…").onFirst().performClick()
        settle(400)
        assertTrue(Route.Ensemble in nav.history)

        // Recommencer depuis le début -> Player.
        reopen()
        onAllNodesWithText("Recommencer depuis le début").onFirst().performClick()
        settle(400)
        assertTrue(nav.history.any { it is Route.Player })

        // Retirer de « Reprendre ».
        reopen()
        onAllNodesWithText("Retirer de « Reprendre »").onFirst().performClick()
        settle(400)
    }
}
