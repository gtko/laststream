package app.laststream.ui.screens.player

import androidx.compose.ui.graphics.Color
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Mode cinéma de la séance, libellés du menu, teintes de la carte de chaleur, bouton de la barre. */
class PlayerCinemaTest {
    @Test
    fun seanceDemarreSArreteEtExpire() {
        var now = 1_000L
        val c = PlayerCinema { now }
        assertFalse(c.active)
        assertTrue(c.hidden().isEmpty())
        c.duration(CinemaDuration.Hour)
        c.toggle(CinemaElement.PartyRequests)
        c.switch(true)
        assertTrue(c.active)
        assertTrue(c.hides(CinemaElement.Markers) && c.hides(CinemaElement.PartyRequests))
        c.duration(CinemaDuration.Always)
        assertEquals(CinemaDuration.Hour, c.state.duration)
        c.tick(10.0, 100.0)
        assertTrue(c.state.active)
        now += CinemaRules.HOUR_MS
        c.tick(20.0, 100.0)
        assertFalse(c.state.active)
        c.duration(CinemaDuration.Film)
        c.switch(true)
        c.tick(99.5, 100.0)
        assertFalse(c.active)
        c.switch(true)
        c.switch(false)
        assertFalse(c.active)
    }

    @Test
    fun libellesTeintesEtBouton() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals(6, CinemaElement.entries.map(CinemaTexts::element).toSet().size)
        assertEquals(3, CinemaDuration.entries.map(CinemaTexts::duration).toSet().size)
        assertEquals("1 h 33 restantes", CinemaTexts.remaining(93 * 60.0))
        assertEquals("12 min restantes", CinemaTexts.remaining(12 * 60.0))
        assertEquals("", CinemaTexts.remaining(-1.0))
        val base = Color.Gray
        val accent = Color.Red
        assertEquals(listOf(base, Color(0xFF5A4A56), Color(0xFFFF7A5C), accent), (0..3).map { heatTint(it, base, accent) })
        assertEquals("Mode cinéma actif", cinemaLabel(true))
        assertTrue(cinemaLabel(false).startsWith("Mode cinéma :"))
        assertTrue(PlayerPanel.Cinema.isPopover && PlayerPanel.React.isPopover && !PlayerPanel.Sources.isPopover)
    }
}
