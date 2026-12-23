package app.laststream.core.props

import app.laststream.core.model.AppUpdate
import app.laststream.core.model.AppUpdateState
import app.laststream.core.repo.NoAppUpdates
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — mise à jour : ordre des versions, et rien d'accepté hors des releases du dépôt. */
class AppUpdatePropertyTest {
    private val version = Arb.list(Arb.int(0..12), 1..4)
    private val sha = "ab".repeat(32)

    @Test
    fun jamaisPlusRecenteQueSoiEtOrdreStrict() = runTest {
        checkAll(PROPS, version, version) { a, b ->
            val x = a.joinToString(".")
            val y = b.joinToString(".")
            assertFalse(AppUpdate.isNewer(x, x))
            assertFalse(AppUpdate.isNewer(x, y) && AppUpdate.isNewer(y, x))
            assertTrue(AppUpdate.isNewer((a.dropLast(1) + (a.last() + 1)).joinToString("."), x))
        }
    }

    @Test
    fun seulesLesReleasesDuDepotSontAcceptees() = runTest {
        checkAll(PROPS, Arb.string(0..40)) { url -> assertNull(AppUpdate.of("1", "v", url, sha, 10)) }
        val good = AppUpdate.RELEASES + "v1/a.apk"
        assertEquals("1.2", assertNotNull(AppUpdate.of("1.2", " ", good, sha.uppercase(), 10)).name)
        assertNull(AppUpdate.of("1", "v", good + "/../../x", sha, 10))
        assertNull(AppUpdate.of("1", "v", good, "abc", 10))
        assertNull(AppUpdate.of("un", "v", good, sha, 10))
        assertNull(AppUpdate.of("1", "v", good, sha, 0))
    }

    @Test
    fun sansMiseAJourIntegreeRienNeSePasse() = runTest {
        checkAll(PROPS, Arb.list(Arb.boolean(), 0..8)) { steps ->
            steps.forEach { if (it) NoAppUpdates.check() else NoAppUpdates.install() }
            assertEquals(AppUpdateState.None, NoAppUpdates.state.value)
        }
    }
}
