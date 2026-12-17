package app.laststream.ui.screens.streaming

import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.isTopLevel
import app.laststream.ui.shell.railId
import app.laststream.ui.shell.routeForRailId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class StreamingUiLogicTest {
    @Test
    fun ongletEnDirectMasqueSansTwitchNiLives() {
        val off = visibleStreamingTabs(StreamFeed(twitch = false, lives = emptyList()))
        assertFalse(StreamingTab.Live in off)
        assertEquals(listOf(StreamingTab.ForYou, StreamingTab.Videos, StreamingTab.Channels, StreamingTab.Later), off)

        val on = visibleStreamingTabs(StreamFeed(twitch = true, lives = emptyList()))
        assertTrue(StreamingTab.Live in on)

        val withLive = visibleStreamingTabs(StreamFeed(twitch = false, lives = listOf(FeedLive("bob", "Bob", "Live"))))
        assertTrue(StreamingTab.Live in withLive)

        assertTrue(StreamingTab.Live in visibleStreamingTabs(null))
    }

    @Test
    fun themesModeTvEtFusionVideos() {
        val v1 = FeedVideo("aaaaaaaaaaa", "V1", "UC1", "Arte")
        val v2 = FeedVideo("bbbbbbbbbbb", "V2", "UC1", "Arte")
        val v3 = FeedVideo("ccccccccccc", "V3", "UC2", "Solo")
        val feed = StreamFeed(videos = listOf(v1, v2, v3), lives = listOf(FeedLive("bob", "Bob", "Stream")), twitch = true)
        val themes = buildTvThemes(feed, english = false)
        assertEquals(listOf("Mes abonnements", "En direct", "Arte"), themes.map { it.name })
        assertEquals(listOf(3, 1, 2), themes.map { it.count })

        val merged = mergedFeedVideos(feed, listOf(v2, FeedVideo("ddddddddddd", "V4", "UC3", "Autre")))
        assertEquals(listOf("aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"), merged.map { it.id })
    }

    @Test
    fun importTakeoutCsvEtHistorique() {
        val csv = """
            Channel Id,Channel Url,Channel Title
            UC1234567890123456789012,https://www.youtube.com/channel/UC1234567890123456789012,"Science Étonnante"
            invalid,https://example.com,Nope
        """.trimIndent()
        val subs = TakeoutImport.parseSubscriptionsCsv(csv)
        assertEquals(1, subs.size)
        assertEquals(StreamPlatform.YOUTUBE, subs.single().p)
        assertEquals("UC1234567890123456789012", subs.single().id)
        assertEquals("Science Étonnante", subs.single().n)

        val history = """
            [{"titleUrl":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
             {"titleUrl":"https://youtu.be/aqz-KE-bpKQ"},
             {"titleUrl":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}]
        """.trimIndent()
        assertEquals(listOf("dQw4w9WgXcQ", "aqz-KE-bpKQ"), TakeoutImport.parseWatchHistoryIds(history))
    }

    @Test
    fun routeDocumentairesDansLeRail() {
        assertTrue(Route.Documentaires.isTopLevel)
        assertEquals("documentaires", Route.Documentaires.railId)
        assertEquals(Route.Documentaires, routeForRailId("documentaires"))
    }
}
