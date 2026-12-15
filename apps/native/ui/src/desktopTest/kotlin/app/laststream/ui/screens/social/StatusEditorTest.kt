package app.laststream.ui.screens.social

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.CustomStatus
import app.laststream.core.model.StatusExpiry
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class StatusEditorTest {
    private val now = 1_797_336_000_000L

    @Test
    fun brouillonVideParDefaut() {
        val d = StatusDraft(null)
        assertFalse(d.hadStatus)
        assertEquals(StatusExpiry.Never, d.expiry)
        assertNull(d.toStatus("  ", now, 60))
        assertEquals(CustomStatus("", "Soirée", null), d.toStatus(" Soirée ", now, 60))
    }

    @Test
    fun lEcheanceExistanteEstConserveeTantQuOnNEnChoisitPasDAutre() {
        val d = StatusDraft(CustomStatus("🍿", "SF", now + 10))
        assertTrue(d.hadStatus)
        assertNull(d.expiry)
        assertEquals(CustomStatus("🍿", "SF", now + 10), d.toStatus("SF", now, 60))
        d.expiry = StatusExpiry.FourHours
        assertEquals(now + 4 * 3_600_000L, d.toStatus("SF", now, 60)?.expiresAt)
        d.expiry = StatusExpiry.Never
        assertNull(d.toStatus("SF", now, 60)?.expiresAt)
        d.emoji = ""
        assertNull(d.toStatus("", now, 60))
    }

    @Test
    fun libellesDesEcheancesEtComptage() {
        val fr = SocialStrings.forCode("fr")
        assertEquals(listOf("dans 4 h", "ce soir", "jamais"), StatusExpiry.entries.map { expiryLabel(it, fr) })
        assertEquals("tonight", expiryLabel(StatusExpiry.Tonight, SocialStrings.forCode("en")))
        assertEquals(3, "a🍿b".codePointCount())
    }
}
