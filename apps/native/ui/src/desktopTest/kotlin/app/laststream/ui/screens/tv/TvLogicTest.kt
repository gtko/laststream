package app.laststream.ui.screens.tv

import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.TvAiring
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvStream
import app.laststream.ui.screens.streaming.agoLabel
import app.laststream.ui.screens.streaming.countLabel
import app.laststream.ui.screens.streaming.sinceLabel
import app.laststream.ui.screens.streaming.videoSub
import app.laststream.ui.screens.streaming.whenLabel
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Logique des écrans TV et Streaming : séance de direct, touches, filtres du guide, libellés. */
class TvLogicTest {
    private fun ch(id: String, vararg urls: String, num: Int? = null, source: String = "freetv") =
        TvChannel(id, id.uppercase(), num = num, source = source, streams = urls.map(::TvStream))

    @Test
    fun laSeanceEssaieChaqueFluxPuisEchoue() {
        val a = ch("a", "u1", "u2")
        val s = LiveSession(listOf(a, ch("b", "v1")), a)
        assertEquals("u1", s.url)
        s.fail()
        assertEquals("u2", s.url)
        assertEquals(1, s.token)
        s.fail()
        assertTrue(s.failed)
        s.retry()
        assertFalse(s.failed)
        assertEquals("u1", s.url)
    }

    @Test
    fun leZappingTourneEnBoucle() {
        val list = listOf(ch("a", "u"), ch("b"), ch("c", "w"))
        val s = LiveSession(list, list[0])
        s.zap(-1)
        assertEquals("c", s.channel.id)
        s.zap(2)
        assertEquals("b", s.channel.id)
        assertNull(s.url)
        val alone = LiveSession(listOf(list[0]), ch("inconnue"))
        alone.zap(1)
        assertEquals("a", alone.channel.id)
        assertEquals(0, alone.token)
    }

    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    private fun key(k: Key) = KeyEvent(k, KeyEventType.KeyDown)

    @Test
    fun touchesDuDirect() {
        assertEquals(LiveKey.Back, liveKeyOf(key(Key.Escape)))
        assertEquals(LiveKey.Up, liveKeyOf(key(Key.ChannelUp)))
        assertEquals(LiveKey.Up, liveKeyOf(key(Key.DirectionUp)))
        assertEquals(LiveKey.Down, liveKeyOf(key(Key.PageDown)))
        assertEquals(LiveKey.Toggle, liveKeyOf(key(Key.Enter)))
        assertEquals(LiveKey.Pause, liveKeyOf(key(Key.Spacebar)))
        assertNull(liveKeyOf(key(Key.A)))
    }

    @Test
    fun filtresDuGuide() {
        val list = listOf(ch("tf1", num = 1), ch("films", source = "pluto"), ch("nature", source = "samsung"), ch("x", source = ""))
        val filters = guideFilters(list)
        assertEquals(listOf("", "#fav", "#tnt", "pluto", "samsung"), filters)
        assertEquals(list, applyGuideFilter(list, filters[0]))
        assertEquals(listOf("tf1"), applyGuideFilter(list, "#tnt").map { it.id })
        assertEquals(listOf("films"), applyGuideFilter(list, "pluto").map { it.id })
        val gone = ch("gone", source = "pluto")
        val favs = listOf(ch("nature", source = "samsung"), gone)
        assertEquals(listOf("nature", "tf1", "films", "x"), applyGuideFilter(list, "", favs).map { it.id })
        assertEquals(listOf("nature", "gone"), applyGuideFilter(list, FAV, favs).map { it.id })
        assertEquals(list[2], applyGuideFilter(list, FAV, favs).first())
    }

    @Test
    fun largeurDesProgrammes() {
        assertEquals(140.dp, programWidth(EpgProgram("c", 0, 600, "court"), 0))
        assertEquals(240.dp, programWidth(EpgProgram("c", 0, 3600, "une heure"), 0))
        assertEquals(420.dp, programWidth(EpgProgram("c", 0, 4 * 3600, "long"), 0))
    }

    @Test
    fun filtresCombinesEtGrilleEpgTemporelle() {
        val list = listOf(
            TvChannel("tf1", "TF1", num = 1, category = "Généraliste", source = "freetv", country = "FR", languages = listOf("fra")),
            TvChannel("flaky", "Instable TV", category = "Généraliste", source = "iptvorg", unreliable = true, country = "FR", languages = listOf("fra")),
            TvChannel("pluto", "Pluto Ciné", category = "Cinéma", source = "pluto", country = "US", languages = listOf("eng")),
        )
        val reliableOnly = filterGuideChannels(list, GuideFilterState(reliable = true))
        assertEquals(listOf("tf1", "pluto"), reliableOnly.map { it.id })
        val byQuery = filterGuideChannels(list, GuideFilterState(query = "cine", reliable = true))
        assertEquals(listOf("pluto"), byQuery.map { it.id })
        val sidebar = guideSidebarEntries(list, emptyList(), GuideFilterState(reliable = true), TvStrings.fr)
        assertTrue(sidebar.any { it.id == ALL && it.count == 2 })
        assertTrue(sidebar.any { it.id == "Cinéma" && it.count == 1 })
        val w0 = epgWindowStart(3600L * 20 + 900L) // 20:15 -> 19:30
        assertEquals(3600L * 19 + 1800L, w0)
        assertEquals(SLOT_WIDTH_DP, epgOffsetDp(w0 + 1800L, w0))
        assertTrue(epgCellWidthDp(w0, w0 + 3600L, w0, w0 + EPG_HOURS * 3600L) > SLOT_WIDTH_DP)
    }

    @Test
    fun logiqueOngletReplay() {
        val t = TvStrings.fr
        val ch1 = ch("tf1", "https://a/1.m3u8", num = 1)
        val now = 1_765_800_000L
        val s1 = TvShow("1", "Koh-Lanta", popularity = 80.0, genreIds = listOf(10764), airings = listOf(TvAiring(ch1, EpgProgram("tf1", now + 600, now + 4200, "Koh-Lanta"))))
        val s2 = TvShow("2", "Quotidien", popularity = 95.0, genreIds = listOf(10767))
        assertEquals(7, replayGenreTabs(t).size)
        assertEquals(listOf("1"), filterReplayShows(listOf(s1, s2), 10764).map { it.id })
        assertEquals("2", pickReplayHero(listOf(s1, s2), now, 0)?.show?.id)
        assertEquals(listOf("1"), pickWeekHighlights(listOf(s1, s2), now).map { it.id })
    }

    @Test
    fun libellesDesJoursEtGabarits() {
        assertEquals("mardi 15 décembre", dayLabel("2026-12-15", english = false))
        assertEquals("Tuesday, December 15", dayLabel("2026-12-15", english = true))
        assertEquals("pas une date", dayLabel("pas une date", english = false))
        assertEquals("Fin à 21:00", fill("Fin à {stop}", "stop" to "21:00"))
    }

    @Test
    fun libellesDuStreaming() {
        Strings.current = Strings.forLanguage("fr")
        val t = TvStrings.current
        val now = 1_765_800_000_000L
        assertEquals("", agoLabel("illisible", now, t))
        assertEquals("il y a 3 h", agoLabel(iso(now - 3 * 3_600_000), now, t))
        assertEquals("il y a 2 j", agoLabel(iso(now - 2 * 86_400_000), now, t))
        assertEquals("il y a 3 sem.", agoLabel(iso(now - 21 * 86_400_000L), now, t))
        assertEquals("il y a 5 min", agoLabel(iso(now - 5 * 60_000), now, t))
        assertEquals("à l’instant", agoLabel(iso(now - 10_000), now, t))
        assertEquals("depuis 12 min", sinceLabel(iso(now - 12 * 60_000), now, t))
        assertEquals("depuis 2 h 05", sinceLabel(iso(now - 125 * 60_000), now, t))
        assertEquals("", sinceLabel("", now, t))
        assertEquals("D’un instant à l’autre", whenLabel(iso(now - 1000), now, 0, t))
        assertEquals("Dans 25 min", whenLabel(iso(now + 25 * 60_000), now, 0, t))
        assertTrue(whenLabel(iso(now + 3 * 3_600_000), now, 0, t).let { it.startsWith("Aujourd’hui") || it.startsWith("Demain") })
        assertTrue(whenLabel(iso(now + 26 * 3_600_000), now, 0, t).let { it.startsWith("Demain") || it.contains(" · ") })
        assertTrue(whenLabel(iso(now + 5 * 86_400_000L), now, 0, t).startsWith("2025-12-"))
        assertEquals("", whenLabel("x", now, 0, t))
        assertEquals("999", countLabel(999))
        assertEquals("12.4 k", countLabel(12_420))
        assertEquals("2 M", countLabel(2_000_000))
        assertEquals("Blender · il y a 3 h", videoSub(FeedVideo("id", "T", "UC", "Blender", published = iso(now - 3 * 3_600_000)), now))
        assertEquals("Blender", videoSub(FeedVideo("id", "T", "UC", "Blender"), now))
    }

    private fun iso(ms: Long): String = java.time.Instant.ofEpochMilli(ms).toString()
}
