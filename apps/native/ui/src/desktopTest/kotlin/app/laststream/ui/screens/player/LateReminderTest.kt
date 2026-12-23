package app.laststream.ui.screens.player

import app.laststream.core.i18n.Strings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Rappel tard le soir, à la fin d'un épisode. */
class LateReminderTest {
    private val hour = 3_600_000L

    @Test
    fun tardDeVingtTroisHeuresACinqHeures() {
        assertTrue(LateReminder.isLate(23 * hour, 23 * hour, 0))
        assertTrue(LateReminder.isLate(4 * hour, 4 * hour, 0))
        assertFalse(LateReminder.isLate(5 * hour, 6 * hour, 0))
        assertFalse(LateReminder.isLate(21 * hour, 26 * hour, 0))
        // Fuseau : 22 h UTC, minuit à Paris l'été.
        assertTrue(LateReminder.isLate(22 * hour, 22 * hour, 120))
    }

    @Test
    fun desVingtDeuxHeuresSiLaSuiteFinitApresMinuit() {
        assertTrue(LateReminder.isLate(22 * hour + hour / 2, 24 * hour + 1, 0))
        assertFalse(LateReminder.isLate(22 * hour, 23 * hour, 0))
    }

    @Test
    fun textesAvecLesDeuxHeures() {
        Strings.current = Strings.fr
        assertNull(LateReminder.of(15 * hour, 0, 3600.0, 1.0))
        val r = LateReminder.of(23 * hour, 0, 5400.0, 1.0)!!
        assertTrue(r.kicker.startsWith("Il est 23"), r.kicker)
        assertTrue("0" in r.note.substringAfter("finirait à ").substringBefore('.'), r.note)
        // Deux fois plus vite : fin à 23 h 45.
        assertEquals(true, "45" in LateReminder.of(23 * hour, 0, 5400.0, 2.0)!!.note)
    }
}
