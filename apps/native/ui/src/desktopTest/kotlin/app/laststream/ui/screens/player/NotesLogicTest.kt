package app.laststream.ui.screens.player

import app.laststream.core.i18n.Strings
import app.laststream.core.model.FriendNote
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Notes horodatées (notesTimeline.ts du web), cadre d'aperçu de la barre et petits textes du lecteur. */
class NotesLogicTest {
    private val props = PropTestConfig(seed = 20261217L, iterations = 300)

    private fun note(id: String, pos: Double, who: String = "Camille", pid: String? = "f1") =
        FriendNote(id, who, "#7C5CFF", pos, true, "😂", 0L, authorPid = pid)

    private val notesArb = Arb.list(Arb.int(0, 40).map { i -> note("n${i % 12}", i * 15.0, if (i % 3 == 0) "Léo" else "Camille", "f${i % 3}") }, 0..20)

    @Test
    fun franchissementsSeulementEnLectureNormale() {
        val ns = listOf(note("a", 10.0), note("b", 12.0), note("c", 12.0, pid = "me"))
        assertEquals(listOf("a", "b"), NotesLogic.crossing(9.5, 12.0, ns, emptySet(), "me").map { it.id })
        assertTrue(NotesLogic.crossing(12.0, 9.0, ns, emptySet()).isEmpty(), "recul")
        assertTrue(NotesLogic.crossing(0.0, 20.0, ns, emptySet()).isEmpty(), "saut")
        assertTrue(NotesLogic.crossing(Double.NaN, 10.0, ns, emptySet()).isEmpty())
        assertEquals(listOf("b", "c"), NotesLogic.crossing(9.5, 12.0, ns, setOf("a")).map { it.id })
    }

    @Test
    fun proprietesDesFranchissements() { runBlocking {
        checkAll(props, notesArb, Arb.double(0.0, 600.0, includeNaNs = false), Arb.double(-5.0, 5.0, includeNaNs = false)) { ns, prev, step ->
            val hits = NotesLogic.crossing(prev, prev + step, ns, emptySet(), "f0")
            assertTrue(hits.all { it.positionSec > prev && it.positionSec <= prev + step && it.authorPid != "f0" })
            if (step <= 0 || step > NotesLogic.MAX_JUMP) assertTrue(hits.isEmpty())
            assertEquals(hits.map { it.id }.distinct(), hits.map { it.id })
        }
    } }

    @Test
    fun marqueursGroupesEtBornes() { runBlocking {
        assertTrue(NotesLogic.clusters(listOf(note("a", 1.0)), 0.0).isEmpty())
        assertTrue(NotesLogic.clusters(listOf(note("a", 1.0)), Double.POSITIVE_INFINITY).isEmpty())
        val c = NotesLogic.clusters(listOf(note("a", 100.0), note("b", 101.0), note("c", 500.0)), 1000.0)
        assertEquals(listOf(2, 1), c.map { it.notes.size })
        checkAll(props, notesArb, Arb.double(1.0, 5000.0, includeNaNs = false)) { ns, d ->
            val cs = NotesLogic.clusters(ns, d)
            assertEquals(NotesLogic.unique(ns).size, cs.sumOf { it.notes.size }, "chaque note dans un seul marqueur")
            assertTrue(cs.all { it.at in 0f..1f })
            assertEquals(cs.map { it.at }.sorted(), cs.map { it.at })
        }
    } }

    @Test
    fun ajoutRemplaceEtTrie() { runBlocking {
        checkAll(props, notesArb, notesArb) { a, b ->
            val u = NotesLogic.upsert(a, b)
            assertEquals(u.map { it.id }.distinct(), u.map { it.id })
            assertEquals((a + b).map { it.id }.toSet(), u.map { it.id }.toSet())
            assertEquals(u.sortedBy { it.positionSec }, u)
            b.distinctBy { it.id }.forEach { n -> assertTrue(u.any { it.id == n.id && it.positionSec == b.last { x -> x.id == n.id }.positionSec }) }
        }
    } }

    @Test
    fun saisieEtAuteurs() {
        assertEquals(1, NotesLogic.length("😂"))
        assertEquals(3, NotesLogic.length("a😂b"))
        assertTrue(NotesLogic.canPost("Trop bien"))
        assertTrue(!NotesLogic.canPost("   "))
        assertTrue(!NotesLogic.canPost("x".repeat(141)))
        assertTrue(NotesLogic.canPost("😂".repeat(140)))
        val more: (Int) -> String = { "et $it autres" }
        assertEquals("Camille", NotesLogic.authors(listOf(note("a", 1.0), note("b", 2.0)), more))
        assertEquals("Camille, Léo et 1 autres", NotesLogic.authors(listOf(note("a", 1.0), note("b", 2.0, "Léo"), note("c", 3.0, "Zoé")), more))
    }

    @Test
    fun cadreDApercu() {
        Strings.current = Strings.forLanguage("fr")
        val chapters = listOf(AutoChapter(0.0, 100.0, n = 1, title = "Ouverture", quote = "« Au large ! »"), AutoChapter(100.0, 200.0, n = 2), AutoChapter(200.0, 300.0, SkipKind.Credits, n = 3))
        val a = SeekHover.labelAt(0.1f, 300.0, chapters, emptyList())
        assertEquals("Ouverture", a.name)
        assertEquals("« Au large ! »", a.quote)
        assertEquals(0f, a.from)
        assertTrue(SeekHover.labelAt(0.5f, 300.0, chapters, emptyList()).name!!.contains("2"))
        assertEquals(SeekHover.kindLabel(SkipKind.Credits), SeekHover.labelAt(1f, 300.0, chapters, emptyList()).name)
        val segs = listOf(SkipSegment(SkipKind.Recap, 10.0, 50.0))
        assertEquals(SeekHover.kindLabel(SkipKind.Recap), SeekHover.labelAt(0.1f, 300.0, emptyList(), segs).name)
        assertNull(SeekHover.labelAt(0.9f, 300.0, emptyList(), segs).name)
        assertNull(SeekHover.labelAt(0.5f, 0.0, chapters, segs).name)
        SkipKind.entries.forEach { assertTrue(SeekHover.kindLabel(it).isNotBlank()) }
        assertEquals(0f, SeekHover.clampX(10f, 0f, 100f))
        assertEquals(50f, SeekHover.clampX(10f, 100f, 200f))
        assertEquals(60f, SeekHover.clampX(10f, 500f, 120f))
        assertEquals(440f, SeekHover.clampX(499f, 500f, 120f))
        assertEquals(250f, SeekHover.clampX(250f, 500f, 120f))
    }

    @Test
    fun aidesDeLaBarreEtDesPanneaux() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals(0.25f, SeekHover.played(25.0, 100.0))
        assertEquals(0.6f, SeekHover.played(25.0, 100.0, 0.6f))
        assertEquals(0f, SeekHover.played(25.0, 0.0))
        assertEquals(0.5f, SeekHover.buffered(20.0, 30.0, 100.0))
        assertEquals(0f, SeekHover.buffered(20.0, 30.0, 0.0))
        assertEquals(listOf(0f, 1f, 1.5f), listOf(SeekHover.thumbScale(false, true), SeekHover.thumbScale(true, false), SeekHover.thumbScale(true, true)))
        val g = SeekGesture().apply { widthPx = 200f }
        g.hover(50f)
        assertTrue(g.active)
        assertEquals(0.25f, g.at)
        assertTrue(g.lit(focused = false, remote = false))
        assertEquals("x", g.label { SeekLabel("x", null) }?.name)
        g.drag = 0.9f
        assertEquals(0.9f, g.at)
        assertTrue(g.showsHover(false))
        g.drag = -1f
        g.hover(null)
        assertTrue(!g.active)
        assertTrue(g.lit(focused = true, remote = true))
        assertTrue(!g.lit(focused = true, remote = false))
        assertNull(g.label { SeekLabel("x", null) })
        val desk = BarContext(PlayerPanel.None, {}, tv = false, wide = true, social = true)
        assertEquals(BarButton.entries, BarLayout.right(desk, hasNext = true, hasEpisodes = true, hasWindow = true))
        assertEquals(listOf(BarButton.Tracks, BarButton.Sources), BarLayout.right(desk.copy(tv = true, social = false), hasNext = false, hasEpisodes = false, hasWindow = true))
        assertEquals(48f, TopDims.of(false).back.value)
        assertEquals(40f, TopDims.of(true).back.value)
        assertEquals("1 source", pickerCount(1, 1))
        assertEquals("5 sources (2 affichées)", pickerCount(5, 2))
        assertNull(reactError(true))
        assertTrue(reactError(false)!!.isNotBlank())
        assertEquals(22, emojiKeySize("😂"))
        assertEquals(16, emojiKeySize("+"))
        assertEquals(16, emojiKeySize("−"))
        val s4k = StreamSource("a", "x.2160p", "u", "o", "2160p")
        assertTrue(aboveCap(s4k, SourceBudget(maxHeight = 1080)))
        assertTrue(!aboveCap(s4k, SourceBudget()))
        val calls = mutableListOf<String>()
        val noSheet = object : ClipSharer {
            override fun share(path: String, text: String) = false.also { calls += "share" }
            override fun reveal(path: String) = true.also { calls += "reveal" }
            override fun copy(text: String) = true
        }
        shareOrReveal(noSheet, "/c/a.mkv", "t") { calls += "toast" }
        assertEquals(listOf("share", "toast", "reveal"), calls)
        val sheet = object : ClipSharer by noSheet { override fun share(path: String, text: String) = true }
        calls.clear()
        shareOrReveal(sheet, "/c/a.mkv", "t") { calls += "toast" }
        assertTrue(calls.isEmpty())
        assertTrue(!DesktopClipSharer.share("/x", "t"))
        assertTrue(!DesktopClipSharer.reveal("relatif"))
        DesktopClipSharer.copy("chemin")
        assertEquals("Réagir ici", panelTitle(PlayerPanel.React))
    }

    @Test
    fun textesDuPartageEtDesInfos() {
        Strings.current = Strings.forLanguage("fr")
        val movie = TitleSummary("1001", MediaType.Movie, "Film", 2025)
        assertEquals("Film à 1:02", momentText("Film", null, null, 62.0))
        assertTrue(momentText("Série", 1, 3, 10.0).startsWith("Série · S1 É3"))
        assertEquals("1001", noteTargetOf(PlayRequest(movie))?.tmdbId)
        assertNull(noteTargetOf(PlayRequest(movie.copy(id = "tt123"))))
        assertNull(noteTargetOf(PlayRequest(movie.copy(id = ""))))
        assertTrue(infoRows(null, 120).isEmpty())
        val s = StreamSource("s", "Film.2160p.WEB-DL.HEVC", "u", "Torrentio", "2160p", 8_000_000_000, "fr", releaseGroup = "GRP", cached = true)
        val rows = infoRows(s, 120).toMap()
        assertEquals("mpv", rows["Moteur"])
        assertEquals("GRP", rows["Release"])
        assertTrue(rows.getValue("Statut").contains("cache", ignoreCase = true))
        val bare = infoRows(StreamSource("t", "x", "u", "", null, null, null), 120).toMap()
        assertEquals("Inconnu", bare["Origine"])
        assertEquals("Lien direct", bare["Statut"])
    }
}
