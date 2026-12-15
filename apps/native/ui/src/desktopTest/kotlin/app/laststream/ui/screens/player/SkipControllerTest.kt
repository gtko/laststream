package app.laststream.ui.screens.player

import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class SkipControllerTest {
    private val intro = SkipSegment(SkipKind.Intro, 10.0, 70.0)
    private val recap = SkipSegment(SkipKind.Recap, 60.0, 100.0)
    private val credits = SkipSegment(SkipKind.Credits, 1300.0, 1400.0)
    private val duration = 1400.0

    private fun ctl(vararg s: SkipSegment, auto: (SkipKind) -> Boolean = { false }) = SkipController(s.toList(), auto)

    @Test
    fun horsSegmentRienNEstPropose() {
        val c = ctl(intro)
        assertEquals(SkipStep.Idle, c.step(0.0, duration, true))
        assertEquals(SkipStep.Idle, c.step(69.5, duration, true))
        assertEquals(SkipStep.Idle, c.step(500.0, duration, true))
    }

    @Test
    fun boutonPendantLeSegmentAvecUneMargeAuDebut() {
        val c = ctl(intro)
        assertEquals(SkipStep.Offer(intro), c.step(9.8, duration, false))
        assertEquals(SkipStep.Offer(intro), c.step(40.0, duration, false))
        assertTrue(!c.isEmpty)
    }

    @Test
    fun boutonActiveSauteALaFinDuSegment() {
        val c = ctl(intro)
        val step = c.activate(intro, duration, false)
        assertEquals(SkipStep.Seek(intro, 70.0), step)
    }

    @Test
    fun segmentsChevauchantsLePremierAbordePasseAvantLeSuivant() {
        val c = ctl(recap, intro)
        assertEquals(SkipStep.Offer(intro), c.step(65.0, duration, false))
        assertEquals(SkipStep.Offer(recap), c.step(70.0, duration, false))
    }

    @Test
    fun sautAutomatiqueUneSeuleFoisMemeApresUnRetourEnArriere() {
        val c = ctl(intro, auto = { it == SkipKind.Intro })
        assertEquals(SkipStep.Seek(intro, 70.0), c.step(12.0, duration, false))
        // Retour en arrière manuel dans la plage : plus de saut automatique, le bouton reste proposé.
        assertEquals(SkipStep.Offer(intro), c.step(20.0, duration, false))
    }

    @Test
    fun sautAutomatiqueSeulementPourLesTypesDemandes() {
        val c = ctl(intro, credits, auto = { it == SkipKind.Recap })
        assertEquals(SkipStep.Offer(intro), c.step(20.0, duration, true))
        assertEquals(SkipStep.Offer(credits), c.step(1310.0, duration, true))
    }

    @Test
    fun generiqueFinalDeclencheLEpisodeSuivant() {
        val c = ctl(credits)
        assertEquals(SkipStep.Offer(credits), c.step(1300.0, duration, true))
        assertEquals(SkipStep.Next(credits), c.activate(credits, duration, true))
        val auto = ctl(credits, auto = { it == SkipKind.Credits })
        assertIs<SkipStep.Next>(auto.step(1350.0, duration, true))
    }

    @Test
    fun generiqueSansEpisodeSuivantOuTropTotNEstPasPropose() {
        assertEquals(SkipStep.Idle, ctl(credits).step(1310.0, duration, false))
        // Commence avant les 15 % finaux : ignoré.
        val early = SkipSegment(SkipKind.Credits, 400.0, 500.0)
        assertEquals(SkipStep.Idle, ctl(early).step(450.0, duration, true))
        // Sans durée connue : pas de générique.
        assertEquals(SkipStep.Idle, ctl(credits).step(1310.0, 0.0, true))
        // Après la fin de la vidéo : plus rien.
        assertEquals(SkipStep.Idle, ctl(credits).step(1400.0, duration, true))
    }

    @Test
    fun generiqueSansSuiteSauteJusquALaFinDeLaVideo() {
        val long = SkipSegment(SkipKind.Credits, 1300.0, 1500.0)
        assertEquals(SkipStep.Seek(long, 1399.0), ctl(long).activate(long, duration, false))
    }

    @Test
    fun segmentsInvalidesIgnores() {
        val c = ctl(SkipSegment(SkipKind.Intro, 10.0, 11.0), SkipSegment(SkipKind.Intro, -5.0, 60.0), SkipSegment(SkipKind.Intro, 0.0, Double.POSITIVE_INFINITY))
        assertTrue(c.isEmpty)
        assertEquals(SkipStep.Idle, c.step(20.0, duration, true))
    }

    @Test
    fun sansDureeLaCibleEstLaFinDuSegment() {
        assertEquals(SkipStep.Seek(intro, 70.0), ctl(intro).activate(intro, 0.0, false))
    }

    @Test
    fun libellesDuBoutonSkipButton() {
        app.laststream.core.i18n.Strings.current = app.laststream.core.i18n.Strings.forLanguage("fr")
        assertEquals(
            listOf("Passer l’intro", "Passer le récap", "Passer le générique", "Passer l’aperçu"),
            listOf(SkipKind.Intro, SkipKind.Recap, SkipKind.Credits, SkipKind.Preview).map(::skipLabel),
        )
    }
}
