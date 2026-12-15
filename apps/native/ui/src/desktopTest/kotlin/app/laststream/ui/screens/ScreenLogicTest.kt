package app.laststream.ui.screens

import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.player.PlayerCapabilities
import app.laststream.ui.design.Dpad
import app.laststream.ui.screens.detail.DetailModel
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.PlayTarget
import app.laststream.ui.screens.player.PlayerPhase
import app.laststream.ui.screens.player.PlayerRemote
import app.laststream.ui.screens.player.PlayerRemote.Action
import app.laststream.ui.screens.player.PlayerRemote.Focus
import app.laststream.ui.screens.player.PlayerRemote.Key
import app.laststream.ui.screens.player.PlayerSession
import app.laststream.ui.screens.player.SourceChoice
import app.laststream.ui.screens.player.SourceHandoff
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Logique pure de la fiche et du lecteur : choix de source, télécommande, heure de fin, libellés. */
class ScreenLogicTest {

    private fun src(id: String, quality: String?, score: Double, label: String = id) =
        StreamSource(id, label, "https://example.invalid/$id", "test", quality, score = score)

    // ---------- Choix de la source ----------

    @Test fun hauteurLueDansQualiteLibelleOuFichier() {
        assertEquals(1080, SourceChoice.heightOf(src("a", "1080p", 0.0)))
        assertEquals(2160, SourceChoice.heightOf(src("b", null, 0.0, label = "Film.2025.4K.HDR")))
        assertEquals(2160, SourceChoice.heightOf(src("c", "UHD", 0.0)))
        assertEquals(720, SourceChoice.heightOf(StreamSource("d", "x", "u", "o", filename = "Film.720p.mkv")))
        assertEquals(0, SourceChoice.heightOf(src("e", null, 0.0, label = "Version longue")))
    }

    @Test fun classementParScorePuisOrdreDuServeur() {
        val list = listOf(src("a", "1080p", 0.5), src("b", "720p", 0.9), src("c", "480p", 0.5))
        assertEquals(listOf("b", "a", "c"), SourceChoice.rank(list).map { it.id })
    }

    @Test fun plafondDeLAppareilPasseDAbord() {
        // Box TV < 3 Go : plafond 1080p, la 4K passe derrière malgré son score.
        val list = listOf(src("uhd", "2160p", 0.99), src("hd", "1080p", 0.6), src("sd", "720p", 0.7))
        assertEquals(listOf("sd", "hd", "uhd"), SourceChoice.rank(list, maxVideoHeight = 1080).map { it.id })
        assertEquals("uhd", SourceChoice.best(list)?.id)
        assertNull(SourceChoice.best(emptyList()))
    }

    @Test fun sourceSuivanteApresEchecs() {
        val ranked = listOf(src("a", null, 0.0), src("b", null, 0.0), src("c", null, 0.0))
        assertEquals("b", SourceChoice.nextAfter(ranked, setOf("a"))?.id)
        assertEquals("c", SourceChoice.nextAfter(ranked, setOf("a", "b"))?.id)
        assertNull(SourceChoice.nextAfter(ranked, setOf("a", "b", "c")))
    }

    @Test fun tailleEtQualiteLisibles() {
        assertEquals("2,4 Go", SourceChoice.sizeLabel(2_400_000_000))
        assertEquals("2 Go", SourceChoice.sizeLabel(2_000_000_000))
        assertEquals("850 Mo", SourceChoice.sizeLabel(850_000_000))
        assertEquals("2.4 GB", SourceChoice.sizeLabel(2_400_000_000, french = false))
        assertNull(SourceChoice.sizeLabel(null))
        assertEquals("4K", SourceChoice.qualityTag(src("a", "2160p", 0.0)))
        assertEquals("1080p", SourceChoice.qualityTag(src("a", "1080", 0.0)))
    }

    @Test fun passageDeSourceUneSeuleFoisPourLaMemeDemande() {
        val g = ScreenGraph(null)
        val req = PlayRequest(g.movie)
        SourceHandoff.put(req, g.streams, "s3")
        assertNull(SourceHandoff.take(PlayRequest(g.series, 1, 1)))
        assertEquals("s3", SourceHandoff.take(req)?.second)
        assertNull(SourceHandoff.take(req))
    }

    // ---------- Télécommande « comme Netflix » ----------

    @Test fun commandesMasqueesUneFlecheAfficheSeulement() {
        for (k in listOf(Key.Left, Key.Right, Key.Up, Key.Down)) {
            assertEquals(Action.Reveal, PlayerRemote.key(k, uiShown = false, focus = Focus.None))
        }
    }

    @Test fun okCommandesMasqueesMetEnPause() {
        assertEquals(Action.TogglePlay, PlayerRemote.key(Key.Ok, uiShown = false, focus = Focus.None))
        assertEquals(Action.TogglePlay, PlayerRemote.key(Key.Ok, uiShown = true, focus = Focus.Seek))
    }

    @Test fun okSurUnBoutonLaisseLeBoutonAgir() {
        assertNull(PlayerRemote.key(Key.Ok, uiShown = true, focus = Focus.Control))
    }

    @Test fun flechesDeplacentEntreLesBoutons() {
        assertEquals(Action.Move(Dpad.Right), PlayerRemote.key(Key.Right, uiShown = true, focus = Focus.Control))
        assertEquals(Action.Move(Dpad.Up), PlayerRemote.key(Key.Up, uiShown = true, focus = Focus.Control))
    }

    @Test fun dixSecondesSeulementSurLaBarre() {
        assertEquals(Action.Seek(-10.0), PlayerRemote.key(Key.Left, uiShown = true, focus = Focus.Seek))
        assertEquals(Action.Seek(10.0), PlayerRemote.key(Key.Right, uiShown = true, focus = Focus.Seek))
        assertEquals(Action.Move(Dpad.Down), PlayerRemote.key(Key.Down, uiShown = true, focus = Focus.Seek))
        // Commandes affichées sans sélection : la flèche sélectionne, sans avancer.
        assertEquals(Action.Reveal, PlayerRemote.key(Key.Right, uiShown = true, focus = Focus.None))
    }

    @Test fun carteEnAttenteSansSelection() {
        assertEquals(Action.Reveal, PlayerRemote.key(Key.Ok, uiShown = false, focus = Focus.None, pending = true))
    }

    @Test fun retourPanneauPuisCommandesPuisSortie() {
        assertEquals(PlayerRemote.BackStep.Panel, PlayerRemote.back(panelOpen = true, uiShown = true))
        assertEquals(PlayerRemote.BackStep.Hide, PlayerRemote.back(panelOpen = false, uiShown = true))
        assertEquals(PlayerRemote.BackStep.Leave, PlayerRemote.back(panelOpen = false, uiShown = false))
    }

    // ---------- Heure de fin ----------

    private val h = 3_600_000L
    private val m = 60_000L

    @Test fun heureArrondieALaMinute() {
        val t = 20 * h + 27 * m + 40_000 // 20:27:40 UTC
        assertEquals("20 h 28", EndTime.clockAt(t, 0, french = true))
        assertEquals("8:28 PM", EndTime.clockAt(t, 0, french = false))
        assertEquals("21 h 28", EndTime.clockAt(t, 60, french = true))
        assertEquals("0 h 05", EndTime.clockAt(23 * h + 5 * m, 60, french = true))
        assertEquals("12:00 AM", EndTime.clockAt(0, 0, french = false))
    }

    @Test fun finDuFilm() {
        val now = 18 * h + 30 * m
        assertEquals("Fini vers 20 h 28 si tu lances maintenant", EndTime.movieEndsText(118, null, now, 0, french = true))
        assertEquals("Fini vers 19 h 00 si tu reprends maintenant", EndTime.movieEndsText(118, 30 * 60.0, now, 0, french = true))
        assertEquals("Done around 8:28 PM if you start now", EndTime.movieEndsText(118, null, now, 0, french = false))
        assertEquals("", EndTime.movieEndsText(null, null, now, 0))
        assertEquals(now + 3_600_000, EndTime.endsAt(now, 7200.0, rate = 2.0))
    }

    @Test fun finDeSaisonEtAvantMinuit() {
        val now = 22 * h
        val eps = listOf(45 * 60.0, 45 * 60.0, 45 * 60.0, 45 * 60.0)
        assertEquals(
            "Encore 2 épisodes avant minuit · Saison finie vers 1 h 00 si tu enchaînes",
            EndTime.seasonEndsText(eps, 0.0, now, 0, french = true),
        )
        // Avant 18 h : pas de compte avant minuit.
        assertEquals("Saison finie vers 15 h 00 si tu enchaînes", EndTime.seasonEndsText(eps, 0.0, 12 * h, 0, french = true))
        assertEquals("Dernier épisode de la saison, fini vers 12 h 30", EndTime.seasonEndsText(listOf(45 * 60.0), 15 * 60.0, 12 * h, 0, french = true))
        assertEquals("", EndTime.seasonEndsText(emptyList(), 0.0, now, 0))
    }

    @Test fun dureesEtPositions() {
        assertEquals("48 min", EndTime.formatMinutes(48))
        assertEquals("1 h 58", EndTime.formatMinutes(118))
        assertEquals("1 h 05", EndTime.formatMinutes(65))
        assertEquals("2 h", EndTime.formatMinutes(120))
        assertEquals("1:02:03", EndTime.clock(3723.0))
        assertEquals("4:05", EndTime.clock(245.0))
    }

    // ---------- Libellés de la fiche ----------

    @Test fun libelleDuBoutonLecture() {
        val fr = Strings.forLanguage("fr")
        assertEquals("Lecture", DetailModel.playLabel(PlayTarget(null, null, false, 0.0), fr))
        assertEquals(fr.resume, DetailModel.playLabel(PlayTarget(null, null, true, 900.0), fr))
        assertEquals("Lecture S1 É1", DetailModel.playLabel(PlayTarget(1, 1, false, 0.0), fr))
        assertEquals("Reprendre · S2 É3", DetailModel.playLabel(PlayTarget(2, 3, true, 10.0), fr))
    }

    @Test fun appreciationEtNote() {
        assertEquals("Excellent", DetailModel.scoreLabel(8.1, true).first)
        assertEquals("Très bien", DetailModel.scoreLabel(7.6, true).first)
        assertEquals("Mitigé", DetailModel.scoreLabel(5.2, true).first)
        assertEquals(DetailModel.TONE_LO, DetailModel.scoreLabel(3.0, true).second)
        assertEquals("7,6", DetailModel.scoreText(7.63, true))
        assertEquals("8.0", DetailModel.scoreText(8.0, false))
        assertEquals("JD", DetailModel.initials("Jean Dupont"))
    }

    // ---------- Séance de lecture ----------

    private fun session(g: ScreenGraph, engine: FakePlayerEngine, req: PlayRequest) =
        PlayerSession(engine, g, AppPreferences(g.settings), CoroutineScope(Dispatchers.Unconfined), req, lowEnd = true)

    @Test fun lanceLaMeilleureSourceALaPositionDemandee() {
        val g = ScreenGraph(null)
        val engine = FakePlayerEngine(capabilities = PlayerCapabilities(maxVideoHeight = 1080))
        val s = session(g, engine, PlayRequest(g.movie, startSec = 1925.0))
        s.start()
        // 2160p hors plafond : la 1080p (meilleur score restant) est lancée.
        assertEquals("https://example.invalid/a.mkv", engine.loads.single().first)
        assertEquals(1925.0, engine.loads.single().second.startSec)
        assertTrue(engine.loads.single().second.lowEnd)
        s.onStarted()
        assertEquals(PlayerPhase.Playing, s.phase)
    }

    @Test fun sceneCulteSeMetEnPauseASaFinUneSeuleFois() {
        val g = ScreenGraph(null)
        val engine = FakePlayerEngine()
        val s = session(g, engine, PlayRequest(g.movie, startSec = 100.0, pauseAtSec = 160.0))
        s.start()
        engine.seek(150.0)
        assertFalse(engine.state.value.paused)
        engine.seek(160.5)
        assertTrue(engine.state.value.paused)
        engine.setPaused(false)
        engine.seek(170.0)
        assertFalse(engine.state.value.paused, "Lecture continue le film après la scène")
        s.onPosition(200.0)
        assertFalse(engine.state.value.paused)
    }

    @Test fun erreurDeLectureBasculeSurLaSourceSuivante() {
        val g = ScreenGraph(null)
        val engine = FakePlayerEngine()
        val s = session(g, engine, PlayRequest(g.movie))
        s.start()
        engine.seek(600.0)
        s.onError("décodage")
        assertEquals(2, engine.loads.size)
        assertEquals("s1", s.current?.id)
        assertEquals(600.0, engine.loads.last().second.startSec)
        s.onError("réseau")
        s.onError("réseau")
        assertEquals(PlayerPhase.Error, s.phase)
        assertTrue(s.errorMessage!!.isNotBlank())
    }

    @Test fun progressionEnregistree() {
        val g = ScreenGraph(null)
        val engine = FakePlayerEngine()
        val s = session(g, engine, PlayRequest(g.movie))
        s.start()
        engine.seek(1234.0)
        s.saveProgress()
        val deadline = System.currentTimeMillis() + 3000
        while (g.saved.isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(10)
        assertEquals(1234.0, g.saved.single().second)
        assertEquals(7080.0, g.saved.single().third)
    }
}
