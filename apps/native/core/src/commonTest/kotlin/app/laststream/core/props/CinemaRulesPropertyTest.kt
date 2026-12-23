package app.laststream.core.props

import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import app.laststream.core.model.CinemaState
import app.laststream.core.model.HeatBar
import app.laststream.core.model.HeatRules
import io.kotest.property.Arb
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Mode cinéma et carte de chaleur (model/CinemaRules.kt) : durées, éléments masqués, tranches et teintes. */
class CinemaRulesPropertyTest {
    @Test
    fun uneHeurePuisLeModeSeLeve() = runTest {
        checkAll(PROPS, Arb.long(0L..2_000_000_000_000L), Arb.long(0L..10_000_000L)) { now, later ->
            val hour = CinemaRules.start(CinemaState(duration = CinemaDuration.Hour), now)
            assertEquals(later >= CinemaRules.HOUR_MS, CinemaRules.expired(hour, now + later))
            assertFalse(CinemaRules.filmEnded(hour, 100.0, 100.0))
            val film = CinemaRules.withDuration(hour, CinemaDuration.Film, now)
            assertTrue(film.active)
            assertNull(film.untilMs)
            assertFalse(CinemaRules.expired(film, now + later))
            assertEquals(now + later + CinemaRules.HOUR_MS, CinemaRules.withDuration(film, CinemaDuration.Hour, now + later).untilMs)
            val stopped = CinemaRules.stop(hour)
            assertFalse(stopped.active)
            assertNull(stopped.untilMs)
            assertNull(CinemaRules.withDuration(stopped, CinemaDuration.Hour, now).untilMs)
        }
    }

    @Test
    fun seulsLesElementsCochesSontMasquesPendantLeMode() = runTest {
        checkAll(PROPS, Arb.enum<CinemaElement>(), Arb.enum<CinemaElement>()) { a, b ->
            val off = CinemaRules.toggle(CinemaState(), a)
            assertFalse(CinemaRules.hides(CinemaState(), b))
            assertEquals(a != b, CinemaRules.hides(CinemaRules.start(off, 0L), b))
            assertEquals(CinemaState(), CinemaRules.toggle(off, a))
        }
    }

    @Test
    fun leModeDuFilmSeLeveALaFin() = runTest {
        val film = CinemaRules.start(CinemaState(), 0L)
        checkAll(PROPS, Arb.int(31..10_000), Arb.int(0..10_000)) { duration, time ->
            assertEquals(time >= duration - 1, CinemaRules.filmEnded(film, time.toDouble(), duration.toDouble()))
        }
        assertFalse(CinemaRules.filmEnded(film, 30.0, 30.0))
        assertFalse(CinemaRules.filmEnded(CinemaState(), 100.0, 100.0))
    }

    @Test
    fun barresSelonLaPartDuMaximum() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(-3..50), 0..80)) { counts ->
            val bars = HeatRules.bars(counts)
            if (counts.none { it > 0 }) assertTrue(bars.isEmpty())
            else {
                assertEquals(counts.size, bars.size)
                assertEquals(1f, bars.maxOf { it.height })
                assertTrue(bars.all { it.height in 0f..1f && it.level in 0..3 })
                assertEquals(bars.sortedBy { it.height }.map { it.level }, bars.map { it.level }.sorted())
            }
        }
        val expected = listOf(0, 0, 1, 1, 2, 2, 3, 3)
        assertEquals(expected, HeatRules.bars(listOf(0, 24, 25, 49, 50, 79, 80, 100)).map(HeatBar::level))
    }

    @Test
    fun chaquePositionTombeDansUneTranche() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(0..7_200), 0..40), Arb.int(1..200)) { positions, count ->
            val buckets = HeatRules.buckets(positions.map(Int::toDouble), 7_200.0, count)
            assertEquals(count, buckets.size)
            assertEquals(positions.size, buckets.sum())
        }
        assertEquals(5, HeatRules.bucketAt(50.0, 100.0, 10))
        assertEquals(9, HeatRules.bucketAt(500.0, 100.0, 10))
        assertEquals(-1, HeatRules.bucketAt(1.0, 0.0, 10))
        assertEquals(-1, HeatRules.bucketAt(1.0, 100.0, 0))
        assertEquals(-1, HeatRules.bucketAt(Double.NaN, 100.0, 10))
        assertEquals(listOf(0, 0), HeatRules.buckets(listOf(1.0), 0.0, 2))
    }
}
