package app.laststream.core.props

import app.laststream.core.model.CalEvent
import app.laststream.core.model.CalKind
import app.laststream.core.model.Calendar
import app.laststream.core.model.Civil
import app.laststream.core.model.MediaType
import app.laststream.core.model.Retro
import app.laststream.core.model.Stats
import app.laststream.core.model.Taste
import app.laststream.core.model.TasteSignal
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedTitle
import app.laststream.core.model.Week
import app.laststream.core.model.WeekLane
import app.laststream.core.model.WeekRelease
import app.laststream.core.model.YearPlay
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés des statistiques, de la rétrospective, de la carte du goût, du calendrier et de la semaine. */
class InsightsPropertyTest {
    private val now = 1_797_000_000_000L
    private val media = Arb.element(MediaType.Movie, MediaType.Series)
    private val watched = arbitrary {
        WatchedTitle(media.bind(), Arb.int(1..60).bind().toString(), Arb.int(0..30).bind(), now - Arb.long(0L..400L * Civil.DAY_MS).bind())
    }
    private val play = arbitrary {
        YearPlay(media.bind(), Arb.int(1..30).bind().toString(), Arb.int(0..3).bind(), Arb.int(0..12).bind(), Arb.int(0..180).bind(), Arb.boolean().bind(), now - Arb.long(0L..300L * Civil.DAY_MS).bind())
    }
    private val date = arbitrary { Civil.fromEpochDay(Arb.long(0L..40_000L).bind()) }

    @Test
    fun statsTotauxCoherents() = runTest {
        checkAll(PROPS, Arb.list(watched, 0..40)) { all ->
            val r = Stats.compute(all, emptyMap(), now)
            assertTrue(r.totals.minutes >= 0)
            assertEquals(12, r.months.size)
            assertEquals(7, r.weekday.size)
            assertTrue(r.streak.current <= r.streak.best || r.streak.best == 0)
            assertTrue(Stats.detailTargets(all).size <= Stats.DETAIL_LIMIT)
        }
    }

    @Test
    fun statsMedianeEtTranches() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(-50..300), 0..20), Arb.int(0..23)) { values, hour ->
            val m = Stats.median(values, 42)
            val positive = values.filter { it > 0 }
            assertTrue(if (positive.isEmpty()) m == 42 else m in positive.min()..positive.max())
            assertTrue(Stats.daypartOf(hour) in 0..3)
        }
    }

    @Test
    fun retroMinutesEtPagesBornees() = runTest {
        checkAll(PROPS, Arb.list(play, 0..40)) { plays ->
            val r = Retro.compute(plays, emptyMap(), 2026, null)
            assertTrue(r.minutes >= 0)
            assertEquals(r.empty, r.minutes <= 0)
            assertTrue(Retro.best(r.months) in -1..11)
            assertTrue(r.topMovies.all { it.type == MediaType.Movie })
        }
    }

    @Test
    fun retroAnneeDuRecap() = runTest {
        checkAll(PROPS, date) { d ->
            assertTrue(Retro.yearFor(d) in d.year - 1..d.year)
            val (y, m) = Retro.recapMonthFor(d)
            assertTrue(m in 1..12 && y in d.year - 1..d.year)
        }
    }

    @Test
    fun goutPartsEtVoisins() = runTest {
        val signal = arbitrary { TasteSignal(Arb.list(Arb.element(Taste.GENRES.mapNotNull { it.movie }), 0..4).bind(), Arb.double(-3.0, 3.0).bind()) }
        checkAll(PROPS, Arb.list(signal, 0..30)) { signals ->
            val m = Taste.compute(signals)
            assertTrue(m.liked.all { it.score > 0 } && m.avoided.all { it.score < 0 })
            assertTrue(m.liked.sumOf { it.share } <= 1.0001)
            val taken = (m.liked + m.avoided).map { it.key }.toSet()
            assertTrue(m.nearby.none { it.key in taken })
            assertTrue(Taste.ratingWeight(signals.size / 6.0) in -2.0..3.0)
        }
    }

    @Test
    fun grilleDuMoisEnSemainesCompletes() = runTest {
        checkAll(PROPS, Arb.int(1950..2100), Arb.int(1..12)) { y, m ->
            val grid = Calendar.monthGrid(y, m)
            assertTrue(grid.all { it.size == 7 && it.first().date.weekday == 0 })
            assertEquals(Civil.monthLength(y, m), grid.flatten().count { it.inMonth })
            val (ny, nm) = Calendar.shiftMonth(y, m, 1)
            assertEquals(Calendar.shiftMonth(ny, nm, -1), y to m)
        }
    }

    @Test
    fun deplacementResteDansLeMois() = runTest {
        checkAll(PROPS, date, Arb.element(-7, -1, 1, 7)) { d, delta ->
            val t = Calendar.move(d, delta)
            assertEquals(d.year to d.month, t.year to t.month)
        }
    }

    @Test
    fun episodesFusionnesUneFoisParJour() = runTest {
        val show = TitleSummary("9", MediaType.Series, "S")
        checkAll(PROPS, Arb.list(Arb.int(1..12), 0..8), date) { eps, d ->
            val events = eps.map { CalEvent(d.iso, CalKind.Episode, show, Calendar.episodeLabel(1, it), season = 1, episode = it) }
            val merged = Calendar.mergeEpisodes(events)
            assertEquals(if (eps.isEmpty()) 0 else 1, merged.size)
            assertEquals(merged.size, Calendar.groupByDate(merged)[d.iso]?.size ?: 0)
        }
    }

    @Test
    fun semaineDuLundiAuDimanche() = runTest {
        checkAll(PROPS, date, Arb.list(Arb.int(0..9), 0..20)) { d, offsets ->
            val monday = Week.mondayOf(d)
            assertEquals(0, monday.weekday)
            val events = offsets.mapIndexed { i, o -> WeekRelease(monday.plusDays(o).iso, WeekLane.Cinema, TitleSummary("$i", MediaType.Movie, "T")) }
            val days = Week.byDay(monday, events)
            assertEquals(7, days.size)
            assertEquals(offsets.count { it <= 6 }, days.sumOf { it.second.size })
        }
    }
}
