package app.laststream.ui.screens.player

import androidx.compose.ui.graphics.Color
import app.laststream.core.model.CastMember
import app.laststream.core.model.FriendNote
import app.laststream.core.model.SkipKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PlayerParityLogicTest {
    private fun note(id: String, pos: Double, body: String = "🔥", emoji: Boolean = true, color: String = "#FF5A36") =
        FriendNote(id, "Camille", color, pos, emoji, body, 1_700_000_000_000L, authorPid = "f1")

    @Test
    fun cinemaLoaderContextPrioriseRecapPuisSynopsisPuisCasting() {
        val cast = listOf(CastMember("1", "Timothée Chalamet", "Paul", "https://img/1.jpg"))
        val recap = Recap(emptyList(), RecapEpisode(1, 2, "Épisode 2", "Précédemment dans la série."))
        val withRecap = CinemaLoaderLogic.buildContext(recap, "Synopsis", cast, french = true)
        assertEquals("Précédemment", withRecap?.label)
        assertEquals("Précédemment dans la série.", withRecap?.text)
        assertEquals(1, withRecap?.cast?.size)

        val withSyn = CinemaLoaderLogic.buildContext(null, "Un film culte.", cast, french = false)
        assertEquals("Synopsis", withSyn?.label)
        assertEquals("Un film culte.", withSyn?.text)

        assertNull(CinemaLoaderLogic.buildContext(null, "   ", emptyList()))
    }

    @Test
    fun reactionQueueBorneFileEtCalculeCourbeAnimation() {
        val trimmed = ReactionQueueLogic.trimPending((1..35).toList())
        assertEquals(ReactionQueueLogic.MAX_PENDING, trimmed.size)
        assertEquals(35, trimmed.last())

        for (i in 0L..12L) {
            val x = ReactionQueueLogic.xFractionFor(i)
            assertTrue(x in 0.1f..0.9f)
        }
        val (a0, s0, _) = ReactionQueueLogic.frameTransform(0f)
        val (aMid, sMid, _) = ReactionQueueLogic.frameTransform(0.5f)
        val (aEnd, _, _) = ReactionQueueLogic.frameTransform(1f)
        assertEquals(0f, a0)
        assertEquals(0.4f, s0)
        assertEquals(1f, aMid)
        assertEquals(1f, sMid)
        assertEquals(0f, aEnd)
    }

    @Test
    fun notesTimelineFranchissementRetourEtRegroupement() {
        val n1 = note("n1", 10.0)
        val n2 = note("n2", 10.5, "Génial", emoji = false)
        val n3 = note("n3", 50.0)
        val list = NotesTimelineLogic.upsert(listOf(n1, n3), listOf(n2, n1.copy(body = "😂")))
        assertEquals(3, list.size)
        assertEquals("😂", list.first().body)

        val crossed = NotesTimelineLogic.crossing(9.5, 11.0, list, fired = setOf("n2"))
        assertEquals(listOf("n1"), crossed.map { it.id })
        assertTrue(NotesTimelineLogic.crossing(10.0, 20.0, list).isEmpty())

        val rearmed = NotesTimelineLogic.rearmed(12.0, 9.0, list)
        assertEquals(setOf("n1", "n2"), rearmed)

        val clusters = NotesTimelineLogic.cluster(list, duration = 100.0)
        assertEquals(2, clusters.size)
        assertEquals(2, clusters.first().notes.size)

        assertEquals("Salut", NotesTimelineLogic.validateText("  Salut  "))
        assertNull(NotesTimelineLogic.validateText("   "))
        assertNull(NotesTimelineLogic.validateText("a".repeat(141)))

        assertTrue(NotesTimelineLogic.isFuture(50.0, 10.0, antiSpoiler = true))
        assertFalse(NotesTimelineLogic.isFuture(50.0, 10.0, antiSpoiler = false))
        assertEquals(Color(0xFFFF5A36), NotesTimelineLogic.parseHexColor("#FF5A36", Color.White))
        assertEquals(Color.White, NotesTimelineLogic.parseHexColor("invalid", Color.White))
    }

    @Test
    fun markbarCouleursTooltipsEtBornage() {
        assertEquals(MarkbarLogic.INTRO_COLOR, MarkbarLogic.colorFor(SkipKind.Intro))
        assertEquals(MarkbarLogic.CREDITS_COLOR, MarkbarLogic.colorFor(SkipKind.Credits))
        assertEquals(MarkbarLogic.PREVIEW_COLOR, MarkbarLogic.colorFor(SkipKind.Preview))
        assertEquals("Générique", MarkbarLogic.kindLabel(SkipKind.Credits, french = true))
        assertEquals("Credits", MarkbarLogic.kindLabel(SkipKind.Credits, french = false))

        assertEquals(0f, MarkbarLogic.clampTooltipX(10f, 1000f, 120f))
        assertEquals(880f, MarkbarLogic.clampTooltipX(995f, 1000f, 120f))
        assertEquals("1 min 05 s", MarkbarLogic.formatLength(65.0, french = true))
        assertEquals("15 s", MarkbarLogic.formatLength(15.0, french = true))

        val marks = listOf(SeekMark(SkipKind.Intro, 0.05f, 0.12f))
        val chaps = listOf(AutoChapter(0.0, 50.0, n = 1, title = "Ouverture", quote = "Tout commence ici"))
        val clusters = NotesTimelineLogic.cluster(listOf(note("n1", 25.0, "Top !", emoji = false)), 100.0)
        val info = MarkbarLogic.hoverInfo(
            fraction = 0.25f, durationSec = 100.0, marks = marks, chapters = chaps,
            noteClusters = clusters, currentPosSec = 40.0, antiSpoiler = true, french = true,
        )
        assertEquals("0:25", info.clock)
        assertEquals("Ouverture", info.label)
        assertEquals("« Tout commence ici »", info.quote)
        assertNotNull(info.hoveredChapter)
        assertEquals(1, info.hoveredNotes.size)
    }
}
