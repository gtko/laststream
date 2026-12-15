package app.laststream.ui.screens.player

import androidx.compose.ui.input.key.Key
import app.laststream.core.model.Episode
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter
import app.laststream.player.Track
import app.laststream.player.TrackKind
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ChaptersLangKeysTest {
    private val props = PropTestConfig(seed = 20261215L, iterations = 200)

    private fun dialog(vararg at: Double) = at.map { Cue(it, it + 2, "Réplique à $it") }

    @Test
    fun chapitresParSilences() {
        val cues = dialog(10.0, 14.0, 400.0, 404.0, 900.0, 1500.0, 1504.0)
        val ch = AutoChapters.build(2400.0, cues, listOf(SkipSegment(SkipKind.Credits, 2300.0, 2400.0)))
        assertTrue(ch.size >= 3)
        assertEquals(0.0, ch.first().start)
        assertEquals(SkipKind.Credits, ch.last().kind)
        assertTrue(ch.zipWithNext().all { (a, b) -> a.end <= b.start + 1e-9 })
        assertEquals("Réplique à 10.0", ch.first().quote)
        assertEquals(1, ch.first().n)
        assertEquals(emptyList(), AutoChapters.build(0.0, cues, emptyList()))
    }

    @Test
    fun chapitresNommesDuFichier() {
        val named = listOf(MediaChapter("Prologue", 0.0), MediaChapter("Chapter 2", 600.0), MediaChapter("La fuite", 1200.0))
        val ch = AutoChapters.build(1800.0, emptyList(), emptyList(), named)
        assertEquals(listOf(0.0, 600.0, 1200.0), ch.map { it.start })
        assertEquals(listOf("Prologue", null, "La fuite"), ch.map { it.title })
        assertTrue(AutoChapters.isGenericTitle("Chapitre 03"))
        assertTrue(AutoChapters.isGenericTitle("00:12:00"))
        assertFalse(AutoChapters.isGenericTitle("La fuite"))
        assertEquals(3, AutoChapters.targetCount(600.0))
        assertEquals(20, AutoChapters.targetCount(7200.0))
    }

    @Test
    fun sautDeChapitre() {
        val ch = listOf(AutoChapter(0.0, 100.0, n = 1), AutoChapter(100.0, 300.0, n = 2), AutoChapter(300.0, 400.0, n = 3))
        assertEquals(100.0, AutoChapters.jump(ch, 50.0, 1))
        assertNull(AutoChapters.jump(ch, 350.0, 1))
        assertEquals(100.0, AutoChapters.jump(ch, 150.0, -1))
        assertEquals(0.0, AutoChapters.jump(ch, 101.0, -1))
        assertEquals(2, AutoChapters.marks(ch, 400.0).size)
        assertEquals(emptyList(), AutoChapters.marks(ch, 0.0))
    }

    private val tracks = listOf(
        Track(1, TrackKind.Audio, "Commentaire du réalisateur", "fr"),
        Track(2, TrackKind.Audio, "VFF 5.1", null),
        Track(3, TrackKind.Audio, null, "eng", default = true),
        Track(4, TrackKind.Subtitle, "Forced", "fre", forced = true),
        Track(5, TrackKind.Subtitle, "SDH", "fr"),
        Track(6, TrackKind.Subtitle, null, "fr"),
        Track(7, TrackKind.Subtitle, null, "en"),
    )

    @Test
    fun reglesDeLangue() {
        assertEquals(TrackPick(2, 4), LangPolicy.pick(tracks, LangPrefs(listOf("fr"), "fr")), "VF sans commentaire, forcés de la VF")
        assertEquals(TrackPick(3, 6), LangPolicy.pick(tracks, LangPrefs(listOf("en"), "fr")), "VO + sous-titres complets non SDH")
        assertEquals(TrackPick(3, null), LangPolicy.pick(tracks, LangPrefs(listOf("en"), "fr", rememberedSubtitle = LangPrefs.OFF)))
        assertEquals(TrackPick(3, 6), LangPolicy.pick(tracks, LangPrefs(listOf("fr"), null, rememberedAudio = "en", rememberedSubtitle = "fr")))
        assertEquals(TrackPick(3, null), LangPolicy.pick(tracks, LangPrefs(listOf("de"), null)), "piste par défaut")
        assertEquals(TrackPick(null, null), LangPolicy.pick(emptyList(), LangPrefs(listOf("fr"), "fr")))
        assertEquals("fr", LangPolicy.trackLang(Track(9, TrackKind.Subtitle, "VOSTFR", "und")))
        assertTrue(LangPolicy.isDescriptive(Track(9, TrackKind.Audio, "Audiodescription", "fr")))
        assertEquals("", LangPolicy.normalize("und"))
    }

    @Test
    fun choixMemorise() {
        val chosen = tracks.map { it.copy(selected = it.id == 3 || it.id == 6) }
        assertEquals("en|fr", LangPolicy.remember(chosen))
        assertEquals("en|off", LangPolicy.remember(tracks.map { it.copy(selected = it.id == 3) }))
        assertEquals("en" to "fr", LangPolicy.recall("en|fr"))
        assertEquals(null to null, LangPolicy.recall(null))
        assertEquals(null to "off", LangPolicy.recall("|off"))
    }

    @Test
    fun raccourcisClavier() {
        assertEquals(KeyAction.TogglePlay, PlayerKeys.action(Key.Spacebar))
        assertEquals(KeyAction.Seek(-30.0), PlayerKeys.action(Key.DirectionLeft, shift = true))
        assertEquals(KeyAction.Seek(10.0), PlayerKeys.action(Key.DirectionRight))
        assertEquals(KeyAction.Dialog, PlayerKeys.action(Key.D))
        assertEquals(KeyAction.Open(PlayerPanel.Episodes), PlayerKeys.action(Key.E))
        assertEquals(KeyAction.Chapter(1), PlayerKeys.action(Key.PageDown))
        assertEquals(KeyAction.Clip, PlayerKeys.action(Key.X))
        assertNull(PlayerKeys.action(Key.Q))
        assertEquals(KeyAction.Chapter(-1), PlayerKeys.remoteAction(Key.ChannelUp))
        assertNull(PlayerKeys.remoteAction(Key.Spacebar))
    }

    @Test
    fun precedemment() {
        val eps = (1..2).flatMap { s -> (1..5).map { Episode(s, it, "E$s$it", overview = "Résumé $s.$it. Suite.") } }
        val r = RecapBuilder.build(eps, 2, 3)!!
        assertEquals(2 to 2, r.last.season to r.last.episode)
        assertEquals(listOf(1 to 5, 2 to 1), r.before.map { it.season to it.episode }.takeLast(2))
        assertNull(RecapBuilder.build(eps, 1, 1))
        assertNull(RecapBuilder.build(eps.map { it.copy(overview = null) }, 2, 3))
        assertEquals("Une phrase.", RecapBuilder.firstSentences("Une phrase. Une autre phrase bien plus longue.", 20))
        assertTrue(RecapBuilder.firstSentences("motmotmot ".repeat(30), 40).endsWith("…"))
    }

    @Test
    fun reperesALaMainEtBlocages() {
        val v = OwnMarks.put(null, SkipSegment(SkipKind.Intro, 10.04, 40.0))
        val v2 = OwnMarks.put(v, SkipSegment(SkipKind.Intro, 12.0, 42.0))
        assertEquals(listOf(SkipSegment(SkipKind.Intro, 12.0, 42.0, own = true)), OwnMarks.decode(v2))
        assertEquals(2, OwnMarks.decode(OwnMarks.put(v2, SkipSegment(SkipKind.Credits, 900.0, 960.0))).size)
        assertEquals(emptyList(), OwnMarks.decode("x:1:2;Intro:5:1;Intro:a:b"))
        assertEquals("laststream.player.marks.1399:2:3", OwnMarks.key("1399", 2, 3))
        assertFalse(StallWatch.stalled(true, null, 100_000))
        assertTrue(StallWatch.stalled(true, 0, 15_000))
        assertFalse(StallWatch.stalled(false, 0, 15_000))
        assertTrue(StallWatch.stalled(false, 0, 45_000))
    }

    private val track = arbitrary {
        Track(
            Arb.int(1..20).bind(), Arb.element(TrackKind.entries).bind(),
            Arb.element(listOf("VFF", "Forced", "SDH", "Commentaire", "English", "")).orNull().bind(),
            Arb.element(listOf("fr", "fre", "en", "eng", "de", "und", "")).orNull().bind(),
            forced = Arb.boolean().bind(), default = Arb.boolean().bind(),
        )
    }

    @Test
    fun proprietes() = runBlocking<Unit> {
        checkAll(props, Arb.list(track, 0..10), Arb.element(listOf("fr", "en", "de")), Arb.element(listOf("fr", "en", null))) { list, a, s ->
            val pick = LangPolicy.pick(list, LangPrefs(listOf(a), s))
            pick.audioId?.let { id -> assertTrue(list.any { it.id == id && it.kind == TrackKind.Audio }) }
            pick.subtitleId?.let { id -> assertTrue(list.any { it.id == id && it.kind == TrackKind.Subtitle }) }
        }
        checkAll(props, Arb.list(Arb.double(0.0, 3000.0, includeNaNs = false), 0..40), Arb.double(60.0, 4000.0, includeNaNs = false)) { starts, d ->
            val ch = AutoChapters.build(d, starts.sorted().map { Cue(it, it + 2, "x$it") }, emptyList())
            assertTrue(ch.all { it.start >= 0 && it.end <= d + 1e-9 && it.end > it.start })
            assertTrue(ch.zipWithNext().all { (x, y) -> x.end <= y.start + 1e-9 })
        }
    }
}
