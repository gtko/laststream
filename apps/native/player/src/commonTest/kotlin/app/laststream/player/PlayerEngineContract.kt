package app.laststream.player

import kotlinx.coroutines.test.runTest
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Concept 3 — Contrat de [PlayerEngine] : ce que toute implémentation (libmpv Android, libmpv bureau, lecteur
 * « indisponible ») garantit à l'interface, avant tout chargement de média. Exécuté sur chaque implémentation.
 */
abstract class PlayerEngineContract {
    abstract fun create(): PlayerEngine

    private val engines = mutableListOf<PlayerEngine>()
    private fun engine() = create().also { engines += it }

    @AfterTest
    fun releaseAll() = engines.forEach { it.release() }

    @Test
    fun etatInitialCoherent() {
        val s = engine().state.value
        assertTrue(s.positionSec >= 0 && s.durationSec >= 0 && s.bufferedAheadSec >= 0, "$s")
        assertTrue(s.volume in 0..100 && s.speed > 0, "$s")
        assertTrue(!s.started, "aucun média chargé, aucune image : $s")
    }

    @Test
    fun commandesSansMediaSansErreur() {
        val e = engine()
        e.setPaused(false)
        e.setPaused(true)
        e.seek(12.0)
        e.setVolume(50)
        e.setMuted(true)
        e.setSpeed(1.5)
        e.selectTrack(TrackKind.Subtitle, null)
        e.stop()
    }

    @Test
    fun reculerNeDescendJamaisSousZero() {
        val e = engine()
        e.seekRelative(-1e9)
        assertTrue(e.state.value.positionSec >= 0)
    }

    @Test
    fun fonctionsDuLecteurCompletSansMediaSansErreur() = runTest {
        val e = engine()
        e.tune(Tuning.SubtitleDelay(1.5))
        e.tune(Tuning.SubtitleSpeed(25.0 / 23.976))
        e.tune(Tuning.SubtitleVisible(false))
        e.tune(Tuning.NightAudio(true))
        e.tune(Tuning.NightAudio(false))
        for (mode in PictureMode.entries) e.tune(Tuning.Picture(mode))
        // Sans média, pas d'extrait : un échec propre, jamais une exception.
        assertTrue(e.saveClip(0.0, 15.0, "contrat").isFailure)
    }

    @Test
    fun capacitesCoherentes() = runTest {
        val e = engine()
        val c = e.capabilities
        assertTrue(c.maxVideoHeight >= 0)
        if (!c.frameCapture) assertNull(e.captureFrame())
        assertTrue(PictureMode.Off !in c.pictureModes, "« aucun profil » est toujours possible, il n'est pas annoncé")
    }
}
