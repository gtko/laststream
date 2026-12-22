package app.laststream.ui.design

import androidx.compose.ui.geometry.Rect
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DpadNavTest {
    private fun at(x: Int, y: Int, w: Int = 100, h: Int = 40) = Rect(x.toFloat(), y.toFloat(), (x + w).toFloat(), (y + h).toFloat())

    @Test fun memeLigneSelonLaHauteurCommune() {
        assertTrue(sameLine(at(0, 100), at(300, 110)))
        assertFalse(sameLine(at(0, 100), at(300, 140)))
        // Petit bouton à côté d'une grande affiche : la hauteur du plus petit compte.
        assertTrue(sameLine(at(0, 100, h = 300), at(300, 360)))
    }

    @Test fun coteACoteNestJamaisDessousNiDessus() {
        assertTrue(beside(at(0, 100), at(200, 110)))
        assertFalse(beside(at(0, 100), at(200, 130)))
        assertNull(nextLine(at(0, 100), listOf(at(200, 105)), down = true, screen = 720f))
    }

    @Test fun basVaALaLigneLaPlusProcheMemeDeTravers() {
        val far = at(0, 400)
        val near = at(900, 200)
        assertEquals(near, nextLine(at(0, 100), listOf(far, near), down = true, screen = 720f))
    }

    @Test fun basSauteLEnTeteDUneRangeePourSesCartes() {
        val seeAll = at(1000, 200, h = 30)
        val card = at(0, 240, h = 200)
        assertEquals(card, nextLine(at(0, 100), listOf(seeAll, card), down = true, screen = 720f))
    }

    @Test fun hautAtteintLEnTeteDepuisLeBoutDeLaRangee() {
        val seeAll = at(1100, 200, h = 30)
        val above = at(0, 60, h = 100)
        val first = at(0, 240, h = 200)
        val last = at(900, 240, h = 200)
        assertEquals(seeAll, nextLine(last, listOf(seeAll, above, first), down = false, screen = 720f))
        assertEquals(above, nextLine(first, listOf(seeAll, above, last), down = false, screen = 720f))
    }

    @Test fun rienDansCetteDirection() {
        assertNull(nextLine(at(0, 100), listOf(at(0, 200)), down = false, screen = 720f))
        assertNull(nextLine(at(0, 100), emptyList(), down = true, screen = 720f))
    }

    @Test fun flecheMaintenueRalentieMaisPasUneAutreTouche() {
        val hold = HoldLimiter()
        assertTrue(hold.accept("bas"))
        assertFalse(hold.accept("bas"))
        assertTrue(hold.accept("haut"))
        hold.release()
        assertTrue(hold.accept("haut"))
        Thread.sleep(120)
        assertTrue(hold.accept("haut"))
    }

    @OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
    @Test fun elementPresDuBordRevientAuMilieu() {
        assertEquals(0f, TvBringIntoView.calculateScrollDistance(300f, 100f, 720f))
        assertEquals(390f, TvBringIntoView.calculateScrollDistance(700f, 100f, 720f))
        assertEquals(-310f, TvBringIntoView.calculateScrollDistance(0f, 100f, 720f))
        // Plus grand que l'écran : calé en haut, puis immobile.
        assertEquals(0f, TvBringIntoView.calculateScrollDistance(20f, 700f, 720f))
        assertTrue(TvBringIntoView.calculateScrollDistance(400f, 700f, 720f) > 0f)
    }
}
