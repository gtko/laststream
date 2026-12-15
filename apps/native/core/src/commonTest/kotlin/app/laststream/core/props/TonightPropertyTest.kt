package app.laststream.core.props

import app.laststream.core.model.Civil
import app.laststream.core.model.CivilDate
import app.laststream.core.model.Duel
import app.laststream.core.model.DuelSide
import app.laststream.core.model.MediaType
import app.laststream.core.model.Pick
import app.laststream.core.model.PickFilters
import app.laststream.core.model.PickTitle
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.Scenes
import app.laststream.core.model.SwipeState
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TonightNote
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés du calendrier civil, de « Ce soir ? » (Pick, Duel, SwipeState) et des scènes du jour. */
class TonightPropertyTest {
    private val day = Arb.long(-200_000L..200_000L)
    private val date = arbitrary { Civil.fromEpochDay(day.bind()) }
    private val filters = arbitrary {
        PickFilters(Arb.element(MediaType.Movie, MediaType.Series).bind(), Arb.element(Pick.MOODS.map { it.id }).orNull().bind(), Arb.element(Pick.LENGTHS.map { it.id }).orNull().bind())
    }
    private val title = arbitrary {
        val id = Arb.int(1..400).bind()
        PickTitle(TitleSummary(id.toString(), MediaType.Movie, "T$id", rating = Arb.int(0..10).bind().toDouble()), Arb.list(Arb.element(16, 28, 35, 18, 878), 0..3).bind())
    }
    private val pool = Arb.list(title, 0..20).map { l -> l.distinctBy { it.key } }

    @Test
    fun civilEpochDayAllerRetour() = runTest {
        checkAll(PROPS, day) { d ->
            val c = Civil.fromEpochDay(d)
            assertEquals(d, c.epochDay)
            assertEquals(d, CivilDate.parse(c.iso)?.epochDay)
            assertTrue(c.day in 1..Civil.monthLength(c.year, c.month))
            assertEquals(Civil.weekday(d), c.weekday)
        }
    }

    @Test
    fun civilJourEtMinuteDUnInstant() = runTest {
        checkAll(PROPS, Arb.long(0L..4_000_000_000_000L), Arb.int(-720..840)) { ms, offset ->
            val m = Civil.minuteOfDay(ms, offset)
            assertTrue(m in 0 until 24 * 60)
            assertEquals(Civil.dateOf(ms, offset).plusDays(1), Civil.dateOf(ms + Civil.DAY_MS, offset))
        }
    }

    @Test
    fun pickEffectiveGardeLeChoixExplicite() = runTest {
        checkAll(PROPS, filters, Arb.int(0 until 24 * 60)) { f, minute ->
            val e = Pick.effective(f, minute)
            if (f.length != null) assertEquals(f, e)
            assertEquals(f.media, e.media)
            if (Pick.note(f, minute) != TonightNote.None) assertEquals(null, f.length)
            val params = Pick.discoverParams(e, 1, CivilDate(2026, 12, 15))
            assertEquals("1", params["page"])
        }
    }

    @Test
    fun pickDureeEtHorloge() = runTest {
        checkAll(PROPS, Arb.int(0..2000)) { min ->
            assertTrue(Pick.duration(min).isNotEmpty())
            assertTrue(Regex("""^\d{2}:\d{2}$""").matches(Pick.clock(min)))
            assertTrue(Pick.autoLength(MediaType.Movie, min % (24 * 60)).let { it == null || Pick.length(it) != null })
        }
    }

    @Test
    fun duelTermineSurUnTitreDuLot() = runTest {
        checkAll(PROPS, pool, Arb.list(Arb.boolean(), 1..10)) { list, choices ->
            var s = Duel.start(list) ?: return@checkAll assertTrue(list.size < 2)
            val rounds = s.rounds
            for (c in choices) {
                val side = if (c) DuelSide.Left else DuelSide.Right
                val next = Duel.choose(s, side)
                if (next == null) {
                    val r = Duel.result(s, side)
                    assertTrue(r.winner in list)
                    assertTrue(r.also.none { it.key == r.winner.key })
                    return@checkAll
                }
                assertTrue(next.round <= rounds)
                s = next
            }
        }
    }

    @Test
    fun swipeGardeOuPasseChaqueCarteUneFois() = runTest {
        checkAll(PROPS, pool, Arb.list(Arb.boolean(), 0..30)) { list, moves ->
            var s = SwipeState(list)
            moves.forEach { s = if (it) s.keep() else s.pass() }
            assertTrue(s.at <= list.size)
            assertEquals(s.kept.size, s.kept.map { it.key }.toSet().size)
            assertEquals(s.done, s.current == null)
        }
    }

    @Test
    fun scenesDuJourStablesEtSansSpoiler() = runTest {
        checkAll(PROPS, date, Arb.string(0..8)) { d, profile ->
            val seed = Scenes.seed(d, profile.ifEmpty { null })
            val pick = Scenes.dailyPick(SceneCatalog.ALL, seed, emptyMap())
            assertEquals(Scenes.DAILY_COUNT, pick.size)
            assertEquals(pick, Scenes.dailyPick(SceneCatalog.ALL, seed, emptyMap()))
            assertTrue(pick.none { it.spoiler })
            assertEquals(pick.size, pick.map { it.id }.toSet().size)
        }
    }

    @Test
    fun melangeSeedeEstUnePermutation() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(), 0..40), Arb.string(0..10)) { list, seed ->
            val out = Scenes.seededShuffle(list, seed)
            assertEquals(list.sorted(), out.sorted())
            assertEquals(out, Scenes.seededShuffle(list, seed))
        }
    }

    @Test
    fun fenetreDeSceneAutourDuMoment() = runTest {
        checkAll(PROPS, Arb.element(SceneCatalog.ALL), Arb.int(0..20_000)) { def, at ->
            val w = Scenes.window(def, at.toDouble())
            assertTrue(w.start in 0..at)
            assertTrue(w.stop > at)
            assertNotNull(Scenes.queries(def).firstOrNull())
        }
    }
}
