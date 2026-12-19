package app.laststream.core.props

import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import app.laststream.core.model.CinemaState
import app.laststream.core.model.HeatRules
import io.kotest.property.Arb
import io.kotest.property.arbitrary.double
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

/** Concept 9 — propriétés du mode cinéma et de la carte de chaleur (CinemaRules.kt, playbackSocial.ts du web). */
class CinemaRulesPropertyTest {
    @Test
    fun modeDemarreMasqueEtSArrete() = runTest {
        checkAll(PROPS, Arb.enum<CinemaDuration>(), Arb.long(0L..1_000_000_000L), Arb.long(0L..2 * CinemaRules.HOUR_MS)) { d, now, later ->
            val c = CinemaRules.start(CinemaState(duration = d), now)
            assertTrue(CinemaRules.on(c, now))
            assertEquals(c.hidden, CinemaRules.hidden(c, now))
            val stillOn = d != CinemaDuration.Hour || later < CinemaRules.HOUR_MS
            assertEquals(stillOn, CinemaRules.on(c, now + later))
            val off = CinemaRules.stop(c)
            assertFalse(CinemaRules.on(off, now))
            assertEquals(setOf(CinemaElement.MyPresence), CinemaRules.hidden(off, now, setOf(CinemaElement.MyPresence)))
            assertEquals(c, CinemaRules.withDuration(c, CinemaDuration.Always))
        }
    }

    @Test
    fun casesBasculentEtFinDuFilm() = runTest {
        checkAll(PROPS, Arb.enum<CinemaElement>(), Arb.double(31.0, 20_000.0, includeNaNs = false)) { e, dur ->
            val c = CinemaState(active = true)
            assertEquals(c, CinemaRules.toggle(CinemaRules.toggle(c, e), e))
            assertTrue(CinemaRules.filmEnded(c, dur - 0.5, dur))
            assertFalse(CinemaRules.filmEnded(c, dur - 2, dur))
            assertTrue(CinemaRules.filmEnded(c, 0.0, dur, ended = true))
            assertFalse(CinemaRules.filmEnded(c.copy(duration = CinemaDuration.Always), dur, dur))
        }
        assertEquals(CinemaDuration.Hour, CinemaRules.withDuration(CinemaState(), CinemaDuration.Hour).duration)
        assertNull(CinemaRules.remaining(0.0))
        assertEquals(1 to 33, CinemaRules.remaining(93 * 60.0))
        assertEquals(0 to 12, CinemaRules.remaining(12 * 60.0))
        assertEquals(0 to 1, CinemaRules.remaining(5.0))
    }

    @Test
    fun barresBorneesEtTranches() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(-5..50), 0..80)) { b ->
            val bars = HeatRules.bars(b)
            if (b.none { it > 0 }) assertTrue(bars.isEmpty())
            else {
                assertEquals(b.size, bars.size)
                assertTrue(bars.all { it.h in 0f..1f && it.level in 0..3 })
                assertEquals(1f, bars.maxOf { it.h })
                assertEquals(3, bars.maxOf { it.level })
            }
        }
        checkAll(PROPS, Arb.list(Arb.double(0.0, 7_200.0, includeNaNs = false), 0..40), Arb.int(1..200)) { pos, n ->
            val buckets = HeatRules.buckets(pos, 7_200.0, n)
            assertEquals(n, buckets.size)
            assertEquals(pos.size, buckets.sum())
            pos.forEach { assertTrue(HeatRules.bucketAt(it, 7_200.0, n) in 0 until n) }
        }
        assertEquals(-1, HeatRules.bucketAt(10.0, 0.0, 60))
        assertEquals(List(5) { 0 }, HeatRules.buckets(listOf(1.0), 0.0, 5))
    }
}
