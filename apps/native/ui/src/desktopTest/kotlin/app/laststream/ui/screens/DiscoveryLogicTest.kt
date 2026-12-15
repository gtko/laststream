package app.laststream.ui.screens

import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CalEvent
import app.laststream.core.model.CalKind
import app.laststream.core.model.CivilDate
import app.laststream.core.model.DuelResult
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonPage
import app.laststream.core.model.PersonRole
import app.laststream.core.model.PickDetail
import app.laststream.core.model.PickFilters
import app.laststream.core.model.PickTitle
import app.laststream.core.model.ReleaseKind
import app.laststream.core.model.Retro
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TonightNote
import app.laststream.ui.screens.discover.Paged
import app.laststream.ui.screens.discover.ageAt
import app.laststream.ui.screens.discover.hexColor
import app.laststream.ui.screens.discover.lifeLine
import app.laststream.ui.screens.discover.localMinute
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.longDate
import app.laststream.ui.screens.discover.personRows
import app.laststream.ui.screens.home.laterRow
import app.laststream.ui.screens.insights.RetroPage
import app.laststream.ui.screens.insights.barShare
import app.laststream.ui.screens.insights.dayLabel
import app.laststream.ui.screens.insights.eventLine
import app.laststream.ui.screens.insights.hoursOf
import app.laststream.ui.screens.insights.keyOf
import app.laststream.ui.screens.insights.loadRetro
import app.laststream.ui.screens.insights.loadStats
import app.laststream.ui.screens.insights.loadTaste
import app.laststream.ui.screens.insights.retroPages
import app.laststream.ui.screens.insights.roleLabel
import app.laststream.ui.screens.insights.statTiles
import app.laststream.ui.screens.insights.tasteQuery
import app.laststream.ui.screens.insights.tasteSignals
import app.laststream.ui.screens.scenes.dailyScenes
import app.laststream.ui.screens.scenes.scenePlay
import app.laststream.ui.screens.scenes.sceneSeed
import app.laststream.ui.screens.tonight.PickSelection
import app.laststream.ui.screens.tonight.guidedGenres
import app.laststream.ui.screens.tonight.noteText
import app.laststream.ui.screens.tonight.swipeDeck
import app.laststream.ui.screens.tonight.tonightMeta
import app.laststream.ui.screens.tonight.upcoming
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Logique des écrans de découverte (sans rendu) : textes, tirages, chargements sur la démo. */
class DiscoveryLogicTest {
    private val fr = Strings.forLanguage("fr")
    private val text = DiscoveryText.of(fr)
    private val explore = ExploreText.of(fr)
    private val insights = InsightsText.of(fr)
    private fun pick(id: Int, type: MediaType = MediaType.Movie) = PickTitle(TitleSummary("$id", type, "T$id", year = 2000 + id, rating = 7.5), listOf(16, 35))

    @Test
    fun tiragesSuivantsEnBoucle() {
        val deck = (1..5).map { pick(it) }
        assertEquals(listOf(4, 0, 1), upcoming(deck, 3).map { it.first })
        assertEquals(emptyList(), upcoming(deck.take(1), 0))
    }

    @Test
    fun noteDeLHeure() {
        assertNull(noteText(TonightNote.None, "21:00", text))
        assertTrue(noteText(TonightNote.Under2h, "21:00", text)!!.contains("2 h"))
        assertTrue(noteText(TonightNote.Under90, "22:00", text)!!.contains("1 h 30"))
        assertTrue(noteText(TonightNote.Short, "23:30", text)!!.contains("court"))
    }

    @Test
    fun ligneDInfosDuTitrePropose() {
        val m = tonightMeta(pick(1), PickDetail(125, listOf("Animation")), 20 * 60, text)
        assertEquals("Animation · 2 h 05 · 2001 · 7,5/10 · fini vers 22:05", m)
        assertTrue(tonightMeta(pick(2, MediaType.Series), PickDetail(40), 0, text).startsWith("40 min par épisode"))
    }

    @Test
    fun genresDuDuel() {
        assertEquals("Animation, Comédie", guidedGenres(DuelResult(pick(1), emptyList(), listOf(16, 35)), explore))
    }

    @Test
    fun agesEtDates() {
        assertEquals(29, ageAt(CivilDate(1990, 12, 16), CivilDate(2020, 12, 15)))
        assertEquals(30, ageAt(CivilDate(1990, 12, 15), CivilDate(2020, 12, 15)))
        assertEquals("15 décembre 2026", longDate(CivilDate(2026, 12, 15), insights))
        assertEquals("December 15, 2026", longDate(CivilDate(2026, 12, 15), InsightsText.of(Strings.forLanguage("en"))))
        val p = PersonPage("1", "A", birthday = "1928-05-30", deathday = "2019-03-29", gender = 1)
        assertEquals("Né le 30 mai 1928 · mort le 29 mars 2019 (90 ans)", lifeLine(p, CivilDate(2026, 1, 1), explore, insights))
        assertTrue(lifeLine(p.copy(deathday = null), CivilDate(2026, 1, 1), explore, insights)!!.startsWith("Née le"))
        assertNull(lifeLine(p.copy(birthday = null), CivilDate(2026, 1, 1), explore, insights))
        assertEquals(listOf("popular"), personRows(p.copy(popular = listOf(pick(1).title)), explore).map { it.id })
    }

    @Test
    fun couleursEtBarres() {
        assertEquals(androidx.compose.ui.graphics.Color(0xFFE50914), hexColor("#E50914"))
        assertEquals(hexColor("x"), hexColor("#zz"))
        assertEquals(0f, barShare(0, 10))
        assertEquals(0.04f, barShare(1, 1000))
        assertEquals(1f, barShare(10, 10))
        assertEquals(2, hoursOf(100))
    }

    @Test
    fun libellesDesStatistiques() {
        assertEquals("Réalisateur", roleLabel(PersonRole.Director, explore))
        assertEquals("Scénariste", roleLabel(PersonRole.Creator, explore))
        assertEquals("Acteur", roleLabel(PersonRole.Cast, explore))
        val s = runBlocking { loadStats(DemoGraph().discovery, 1_797_000_000_000L, 60) }
        assertEquals(5, statTiles(s, insights).size)
    }

    @Test
    fun pagesDeLaRetrospective() {
        val r = runBlocking { loadRetro(DemoGraph().discovery, 2026, null, 0) }
        val pages = retroPages(r)
        assertEquals(RetroPage.Time, pages.first())
        assertEquals(RetroPage.Summary, pages.last())
        assertTrue(RetroPage.Month in pages)
        assertTrue(RetroPage.Month !in retroPages(r.copy(month = 3)))
        assertEquals("1 mars 2026", dayLabel("2026-03-01", insights))
        assertEquals("??", dayLabel("??", insights))
        assertEquals(Retro.yearFor(localToday()), Retro.yearFor(localToday()))
    }

    @Test
    fun sortiesDuCalendrier() {
        val t = pick(1).title
        assertEquals("S1 É2 · Pilote", eventLine(CalEvent("2026-12-15", CalKind.Episode, t, "S1 É2", episodeTitle = "Pilote"), insights))
        assertEquals("Au cinéma", eventLine(CalEvent("2026-12-15", CalKind.Movie, t, release = ReleaseKind.Cinema), insights))
        assertEquals("Film", eventLine(CalEvent("2026-12-15", CalKind.Movie, t), insights))
        assertEquals("Avec Agnès", eventLine(CalEvent("2026-12-15", CalKind.Person, t, "Agnès"), insights))
    }

    @Test
    fun carteDuGout() {
        assertEquals(16, tasteQuery("animation")?.genre)
        assertNull(tasteQuery("inconnu"))
        assertEquals("tv:1", keyOf(MediaType.Series, "1"))
        val metas = mapOf("movie:1" to TitleMeta("movie:1", "A", genreIds = listOf(16)), "movie:2" to TitleMeta("movie:2", "B"))
        val signals = tasteSignals(mapOf("movie:1" to 5.0), listOf("movie:1", "movie:2"), listOf("movie:3"), metas)
        assertEquals(1, signals.size)
        assertEquals(3.0, signals[0].weight)
        val g = DemoGraph()
        val map = runBlocking { loadTaste(g.discovery, emptyList()) }
        assertTrue(map.titles > 0)
    }

    @Test
    fun rangeeARegarderPlusTard() {
        assertNull(laterRow(emptyList(), "x"))
        assertEquals(20, laterRow((1..30).map { pick(it).title }, "À regarder plus tard")!!.items.size)
    }

    @Test
    fun paginationSansDoublon() {
        val p = Paged::class.java.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
        p.add(listOf(pick(1).title, pick(2).title))
        assertEquals(2, p.items.size)
        p.more()
        p.add(listOf(pick(2).title))
        assertTrue(p.end)
        assertEquals(2, p.items.size)
    }

    @Test
    fun scenesDuJourEtLecture() = runBlocking {
        val g = DemoGraph()
        assertTrue(sceneSeed(g).endsWith(":local"))
        assertEquals(10, dailyScenes(g).size)
        val film = assertNotNull(g.tonight.sceneFilm(SceneCatalog.ALL.first()))
        val (req, found) = scenePlay(g.tonight, film, 5L)
        assertTrue(found)
        assertTrue(req.startSec >= 0)
        assertTrue(req.pauseAtSec!! > req.startSec, "pause à la fin de la scène")
        assertEquals(5L, g.tonight.seenScenes()[film.def.id])
    }

    @Test
    fun pileDuSwipeSeuleEtAPlusieurs() = runBlocking {
        val g = DemoGraph()
        PickSelection.filters = PickFilters()
        val (deck, none) = swipeDeck(g.tonight, group = false)
        assertTrue(deck.isNotEmpty())
        assertNull(none)
        val (groupDeck, session) = swipeDeck(g.tonight, group = true)
        assertNotNull(session)
        val (again, same) = swipeDeck(g.tonight, group = true)
        assertEquals(session.id, same?.id)
        assertEquals(groupDeck.map { it.key }, again.map { it.key })
        assertTrue(localMinute() in 0 until 24 * 60)
    }
}
