package app.laststream.ui.screens.player

import kotlin.test.Test
import kotlin.test.assertEquals

class PlayerBarFitTest {
    private val fixed = List(4) { 48 }
    private val labels = listOf(BarLabel(48, 200), BarLabel(48, 110), BarLabel(48, 120))

    @Test fun largeurSansLibelle() {
        assertEquals(7 * 48 + 6 * 4, PlayerBarFit.iconsWidth(fixed, labels, 4))
        assertEquals(0, PlayerBarFit.iconsWidth(emptyList(), emptyList(), 4))
    }

    @Test fun tousLesLibellesQuandIlYALaPlace() =
        assertEquals(listOf(true, true, true), PlayerBarFit.shown(360 + 152 + 62 + 72, fixed, labels, 4))

    @Test fun leMoinsUtilePerdLePremierSonLibelle() =
        assertEquals(listOf(true, true, false), PlayerBarFit.shown(360 + 152 + 62 + 71, fixed, labels, 4))

    @Test fun unPlusCourtPeutResterSiLePremierNeTientPas() =
        assertEquals(listOf(false, true, true), PlayerBarFit.shown(360 + 140, fixed, labels, 4))

    @Test fun aucunLibelleSansPlace() =
        assertEquals(listOf(false, false, false), PlayerBarFit.shown(200, fixed, labels, 4))
}
