package app.laststream.ui.screens.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoStreamingRepository
import app.laststream.core.i18n.Strings
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.UpcomingItem
import app.laststream.core.model.VideosPage
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.StreamingRepository
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.flow.MutableStateFlow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** Tests de la rangée « Mes chaînes » (YouTube/Twitch) et des services sur l'accueil. */
@OptIn(ExperimentalTestApi::class)
class HomeChannelsAndServicesTest {
    private fun ComposeUiTest.settle(ms: Long = 600) {
        repeat((ms / 50).toInt()) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    @Test
    fun homeChannelItemsPrioriseLivesPuisVideosSinonChainesSuivies() {
        val yt = FollowedChannel(StreamPlatform.YOUTUBE, "UC1", "Blender")
        val tw = FollowedChannel(StreamPlatform.TWITCH, "live1", "Démo Live")
        val video = FeedVideo("v1", "Sintel", "UC1", "Blender")
        val live = FeedLive("live1", "Démo Live", "Atelier", "Art", 500)

        assertTrue(homeChannelItems(emptyList(), StreamFeed()).isEmpty())

        val combined = homeChannelItems(listOf(yt, tw), StreamFeed(videos = listOf(video), lives = listOf(live)))
        assertEquals(2, combined.size)
        assertIs<HomeChannelItem.Live>(combined[0])
        assertIs<HomeChannelItem.Video>(combined[1])

        val fallback = homeChannelItems(listOf(yt, tw), StreamFeed())
        assertEquals(2, fallback.size)
        assertIs<HomeChannelItem.Channel>(fallback[0])
        assertEquals("ch:yt:UC1", fallback[0].key)
    }

    @Test
    fun rangeeMesChainesAfficheVideosEtOuvreStreamingOuYoutube() {
        Strings.current = Strings.forLanguage("fr")
        val nav = FakeNavigator()
        val opened = mutableListOf<String>()
        val uriHandler = object : UriHandler {
            override fun openUri(uri: String) { opened += uri }
        }
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(
                        LocalAppGraph provides ScreenGraph(null),
                        LocalNavigator provides nav,
                        LocalUriHandler provides uriHandler,
                    ) {
                        HomeChannelsRow(kid = false, memory = rememberFocusMemory())
                    }
                }
            }
            settle(800)
            assertTrue(onAllNodes(hasText("Mes chaînes")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Big Buck Bunny")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("YouTube")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("EN DIRECT")).fetchSemanticsNodes().isNotEmpty())

            onAllNodes(hasText("Big Buck Bunny"))[0].performClick()
            settle(200)
            assertTrue(opened.any { it.contains("aqz-KE-bpKQ") })

            onAllNodes(hasText("Streaming"))[0].performClick()
            settle(200)
            assertTrue(Route.Streaming in nav.history)
        }
    }

    @Test
    fun rangeeMesChainesRepliSurChainesSiFluxEnPanneEtMasqueeEnModeEnfant() {
        Strings.current = Strings.forLanguage("fr")
        val base = ScreenGraph(null)
        val brokenFeedRepo = object : StreamingRepository by DemoStreamingRepository() {
            override suspend fun feed(): StreamFeed = error("network_down")
        }
        val graph = object : AppGraph by base {
            override val streaming: StreamingRepository = brokenFeedRepo
        }
        val nav = FakeNavigator()
        runDesktopComposeUiTest(1280, 720) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides nav) {
                        HomeChannelsRow(kid = false, memory = rememberFocusMemory())
                    }
                }
            }
            settle(800)
            assertTrue(onAllNodes(hasText("Blender")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasText("Blender"))[0].performClick()
            settle(200)
            assertTrue(Route.Streaming in nav.history)
        }

        val disabledRepo = object : StreamingRepository {
            override val enabled = MutableStateFlow(false)
            override val channels = MutableStateFlow(emptyList<FollowedChannel>())
            override val later = MutableStateFlow(emptyList<LaterVideo>())
            override val seen = MutableStateFlow(emptySet<String>())
            override suspend fun refresh() {}
            override suspend fun feed() = StreamFeed()
            override suspend fun videos(offset: Int) = VideosPage(emptyList(), false)
            override suspend fun upcoming() = emptyList<UpcomingItem>()
            override suspend fun discover(platform: String, theme: String) = emptyList<ChannelHit>()
            override suspend fun searchChannels(query: String, platform: String) = emptyList<ChannelHit>()
            override suspend fun follow(channel: FollowedChannel) = Result.success(false)
            override suspend fun unfollow(platform: String, id: String) {}
            override suspend fun toggleLater(video: LaterVideo) = Result.success(false)
            override suspend fun markSeen(videoId: String, seen: Boolean) {}
        }
        val disabledGraph = object : AppGraph by base { override val streaming = disabledRepo }
        runDesktopComposeUiTest(1280, 720) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides disabledGraph, LocalNavigator provides FakeNavigator()) {
                        HomeChannelsRow(kid = true, memory = rememberFocusMemory())
                    }
                }
            }
            settle(400)
            assertTrue(onAllNodes(hasText("Mes chaînes")).fetchSemanticsNodes().isEmpty())
        }
    }
}
