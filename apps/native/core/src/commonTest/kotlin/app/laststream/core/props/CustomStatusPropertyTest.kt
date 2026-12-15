package app.laststream.core.props

import app.laststream.core.model.CustomStatus
import app.laststream.core.model.STATUS_TEXT_MAX
import app.laststream.core.model.StatusExpiry
import app.laststream.core.model.activeCustomStatus
import app.laststream.core.model.customStatusLabel
import app.laststream.core.model.customStatusOf
import app.laststream.core.model.statusExpiryAt
import io.kotest.property.Arb
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés du statut personnalisé (CustomStatusRules.kt). */
class CustomStatusPropertyTest {
    private val now = Arb.long(1_600_000_000_000L..1_900_000_000_000L)
    private val offset = Arb.int(-720..840)

    @Test
    fun lEcheanceEstToujoursDansLeFutur() = runTest {
        checkAll(now, offset) { n, off ->
            assertEquals(n + 4 * 3_600_000L, statusExpiryAt(StatusExpiry.FourHours, n, off))
            val tonight = statusExpiryAt(StatusExpiry.Tonight, n, off)!!
            assertTrue(tonight > n && tonight <= n + 24 * 3_600_000L)
            assertNull(statusExpiryAt(StatusExpiry.Never, n, off))
        }
    }

    @Test
    fun ceSoirTombeA23h59Locales() = runTest {
        // 15 déc. 2026 à 12:00 UTC, heure de Paris (+60) : 23:59 locales = 22:59 UTC.
        val noon = 1_797_336_000_000L
        assertEquals(noon + (10 * 60 + 59) * 60_000L, statusExpiryAt(StatusExpiry.Tonight, noon, 60))
        // Après 23:59 locales : dans 4 h.
        val late = noon + (10 * 60 + 59) * 60_000L + 30_000L
        assertEquals(late + 4 * 3_600_000L, statusExpiryAt(StatusExpiry.Tonight, late, 60))
    }

    @Test
    fun leStatutEstNettoyeEtBorne() = runTest {
        checkAll(Arb.string(0..90), Arb.string(0..3)) { text, emoji ->
            val s = customStatusOf(emoji, text, null)
            if (emoji.isBlank() && text.isBlank()) assertNull(s)
            else {
                s!!
                assertTrue(s.text.length <= STATUS_TEXT_MAX * 2)
                assertEquals(s.text, s.text.trim())
                assertEquals(s.emoji, s.emoji.trim())
            }
        }
        assertEquals(STATUS_TEXT_MAX, customStatusOf("", "x".repeat(100), null)!!.text.length)
        assertEquals("🍿".repeat(STATUS_TEXT_MAX), customStatusOf("", "🍿".repeat(80), null)!!.text)
    }

    @Test
    fun unStatutExpireDisparait() = runTest {
        checkAll(now, Arb.long(-1_000_000L..1_000_000L)) { n, delta ->
            val s = CustomStatus("🍿", "Soirée", n + delta)
            assertEquals(if (delta > 0) s else null, activeCustomStatus(s, n))
            assertEquals(s.copy(expiresAt = null), activeCustomStatus(s.copy(expiresAt = null), n))
        }
        assertNull(activeCustomStatus(null, 0))
    }

    @Test
    fun libelleDuStatut() {
        assertEquals("🍿 Soirée SF", customStatusLabel(CustomStatus("🍿", "Soirée SF")))
        assertEquals("Soirée", customStatusLabel(CustomStatus("", "Soirée")))
        assertEquals("", customStatusLabel(null))
    }
}
