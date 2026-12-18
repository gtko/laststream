package app.laststream.core

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.int
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(io.kotest.common.ExperimentalKotest::class)
class PlaybackBudgetTest {
    @Test fun limitesParAppareil() {
        assertEquals(PlaybackBudget(64, 3, 1, 24), PlaybackBudget.forDevice(Platform.AndroidTv))
        assertEquals(PlaybackBudget(128, 4, 2, 48), PlaybackBudget.forDevice(Platform.AndroidPhone))
        assertEquals(PlaybackBudget(256, 6, 3, 96), PlaybackBudget.forDevice(Platform.Desktop))
        assertEquals(1080, PlaybackBudget.height("auto", 1080))
        assertEquals(0, PlaybackBudget.height("auto", 0))
        assertEquals(720, PlaybackBudget.height("720p", 0))
        assertEquals(1080, PlaybackBudget.height("2160p", 1080))
        assertEquals(0, PlaybackBudget.height("illisible", -1))
        assertEquals(0, PlaybackBudget.height("0p", -1))
    }

    @Test fun lesPlafondsRespectentLeMaterielEtLaPreference() = runTest {
        checkAll(PropTestConfig(seed = 45L, iterations = 1000), Arb.int(1..4320), Arb.int(1..4320)) { h, user ->
            val limit = PlaybackBudget.height("${user}p", h)
            assertEquals(minOf(h, user), limit)
            for (p in Platform.entries) {
                val budget = PlaybackBudget.forDevice(p)
                assertTrue(budget.imageBytes(h.toLong()) in 0..(h / 5).toLong())
                assertEquals(budget.imagesMiB * 1048576L, budget.imageBytes(Long.MAX_VALUE))
            }
        }
    }
}
