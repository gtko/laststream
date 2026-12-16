package app.laststream.ui.screens.player

import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SkipLogicTest {
    private val props = PropTestConfig(seed = 20261215L, iterations = 300)
    private val intro = SkipSegment(SkipKind.Intro, 60.0, 150.0)
    private val credits = SkipSegment(SkipKind.Credits, 2500.0, 2640.0, confidence = 0.95)

    @Test
    fun segmentActif() {
        val segs = listOf(intro, credits)
        assertEquals(intro, SkipLogic.active(segs, 59.8))
        assertEquals(intro, SkipLogic.active(segs, 100.0))
        assertNull(SkipLogic.active(segs, 149.5), "plus de bouton dans la dernière seconde")
        assertNull(SkipLogic.active(segs, 2600.0), "le générique relève de la carte épisode suivant")
        assertNull(SkipLogic.active(listOf(intro.copy(confidence = 0.3)), 100.0), "peu sûr : pas de bouton")
    }

    @Test
    fun debutDuGenerique() {
        assertEquals(2500.0, SkipLogic.creditsStart(listOf(credits), 2640.0))
        assertEquals(2615.0, SkipLogic.creditsStart(listOf(credits.copy(inferred = true)), 2640.0), "déduit : repli sur 25 s")
        assertNull(SkipLogic.realCreditsStart(listOf(credits.copy(startSec = 100.0)), 2640.0), "trop tôt")
        assertEquals(2000.0, SkipLogic.realCreditsStart(listOf(credits.copy(startSec = 2000.0, own = true)), 2640.0), "repère sûr : fenêtre élargie")
        assertNull(SkipLogic.creditsStart(emptyList(), 30.0))
        assertNull(SkipLogic.creditsStart(emptyList(), 0.0))
    }

    @Test
    fun carteEpisodeSuivant() {
        val segs = listOf(credits)
        assertFalse(SkipLogic.nextCard(segs, 2400.0, 2640.0, true, true).show)
        assertEquals(NextCard(true), SkipLogic.nextCard(segs, 2510.0, 2640.0, true, false))
        assertEquals(NextCard(true), SkipLogic.nextCard(segs, 2510.0, 2640.0, true, true), "compte à rebours seulement à la fin")
        val c = SkipLogic.nextCard(segs, 2633.0, 2640.0, true, true)
        assertEquals(7, c.countdown)
        assertFalse(SkipLogic.nextCard(segs, 2633.0, 2640.0, false, true).show)
        val post = segs + SkipSegment(SkipKind.PostCredits, 2600.0, 2635.0)
        assertNull(SkipLogic.nextCard(post, 2632.0, 2640.0, true, true).countdown, "attend la fin de la scène post-générique")
        assertFalse(SkipLogic.nextCard(listOf(SkipSegment(SkipKind.Intro, 2610.0, 2640.0)), 2620.0, 2640.0, true, true).show)
    }

    @Test
    fun sautAutomatiqueEtLibelles() {
        assertTrue(SkipLogic.autoSkip(intro, intro = true, recap = false))
        assertFalse(SkipLogic.autoSkip(intro.copy(inferred = true), intro = true, recap = true))
        assertFalse(SkipLogic.autoSkip(intro.copy(confidence = 0.6), intro = true, recap = true))
        assertTrue(SkipLogic.autoSkip(SkipSegment(SkipKind.Recap, 0.0, 30.0), intro = false, recap = true))
        assertFalse(SkipLogic.autoSkip(credits, intro = true, recap = true))
        assertTrue(SkipLogic.label(intro.copy(inferred = true)).endsWith(" ?"))
        assertEquals(5, SkipKind.entries.map { SkipLogic.label(SkipSegment(it, 0.0, 9.0)) }.toSet().size)
    }

    @Test
    fun reperesDeLaBarre() {
        val m = SkipLogic.marks(listOf(intro, credits, credits.copy(startSec = 10.0, own = false, confidence = 0.95)), 2640.0)
        assertEquals(2, m.size)
        assertTrue(m.all { it.from in 0f..1f && it.to in 0f..1f })
        assertEquals(emptyList(), SkipLogic.marks(listOf(intro), 0.0))
    }

    @Test
    fun chapitresNommes() {
        assertEquals(SkipKind.Intro, SkipLogic.classify("Générique d'ouverture", 0.0, 1000.0))
        assertEquals(SkipKind.Credits, SkipLogic.classify("End Credits", 900.0, 1000.0))
        assertEquals(SkipKind.Recap, SkipLogic.classify("Précédemment", 0.0, 1000.0))
        assertEquals(SkipKind.Preview, SkipLogic.classify("Prochain épisode", 990.0, 1000.0))
        assertEquals(SkipKind.Credits, SkipLogic.classify("Générique", 900.0, 1000.0))
        assertEquals(SkipKind.Intro, SkipLogic.classify("Générique", 30.0, 1000.0))
        assertNull(SkipLogic.classify("Chapitre 3", 30.0, 1000.0))
        assertNull(SkipLogic.classify("", 30.0, 1000.0))
        val segs = SkipLogic.fromChapters(
            listOf(MediaChapter("Opening", 30.0), MediaChapter("Partie 1", 120.0), MediaChapter("Intro", 125.0), MediaChapter("Ending", 1300.0)),
            1400.0,
        )
        assertEquals(listOf(SkipKind.Intro, SkipKind.Credits), segs.map { it.kind })
        assertEquals(120.0, segs[0].endSec)
        assertEquals(1400.0, segs[1].endSec)
    }

    @Test
    fun prioriteDesReperes() {
        val own = listOf(SkipSegment(SkipKind.Intro, 50.0, 140.0, own = true))
        val merged = SkipLogic.merge(own, listOf(intro, credits))
        assertEquals(listOf(own[0], credits), merged)
    }

    @Test
    fun outilMarquer() {
        assertEquals(MarkRange(100.0, 130.0), MarkTool.initial(100.0, 2000.0))
        assertEquals(MarkRange(1997.0, 2000.0), MarkTool.initial(5000.0, 2000.0))
        assertEquals(MarkRange(0.0, 3.0), MarkTool.initial(0.0, 2.0))
        val r = MarkRange(100.0, 130.0)
        assertEquals(MarkRange(127.0, 130.0), MarkTool.move(r, true, 129.0, 2000.0))
        assertEquals(MarkRange(100.0, 103.0), MarkTool.move(r, false, 50.0, 2000.0))
        assertEquals(r, MarkTool.move(r, false, Double.NaN, 2000.0))
        assertEquals(SkipKind.Credits, MarkTool.guess(MarkRange(1800.0, 1900.0), 2000.0))
        assertEquals(SkipKind.Intro, MarkTool.guess(r, 2000.0))
        assertFalse(MarkRange(1.0, 2.0).valid)
    }

    private val seg = arbitrary {
        val a = Arb.double(0.0, 3000.0, includeNaNs = false).bind()
        SkipSegment(
            Arb.element(SkipKind.entries).bind(), a, a + Arb.double(3.0, 400.0, includeNaNs = false).bind(),
            inferred = Arb.boolean().bind(), confidence = Arb.double(0.0, 1.0, includeNaNs = false).orNull().bind(), own = Arb.boolean().bind(),
        )
    }

    @Test
    fun proprietes() = runBlocking<Unit> {
        checkAll(props, Arb.list(seg, 0..6), Arb.double(0.0, 4000.0, includeNaNs = false), Arb.double(1.0, 4000.0, includeNaNs = false)) { segs, t, d ->
            SkipLogic.active(segs, t)?.let { assertTrue(t >= it.startSec - 0.25 && t < it.endSec && it.kind != SkipKind.Credits) }
            val c = SkipLogic.nextCard(segs, t, d, hasNext = true, auto = true)
            c.countdown?.let { assertTrue(it in 0..10 && c.show) }
            assertTrue(SkipLogic.marks(segs, d).all { it.from in 0f..1f && it.to in 0f..1f })
            val start = SkipLogic.creditsStart(segs, d)
            if (start != null) assertTrue(start < d)
        }
        checkAll(props, Arb.double(-100.0, 5000.0, includeNaNs = false), Arb.double(-100.0, 5000.0, includeNaNs = false), Arb.boolean(), Arb.double(4.0, 4000.0, includeNaNs = false)) { a, t, startHandle, d ->
            val r = MarkTool.move(MarkTool.initial(a, d), startHandle, t, d)
            assertTrue(r.valid && r.start >= 0 && r.end <= d + 1e-9)
        }
    }
}
