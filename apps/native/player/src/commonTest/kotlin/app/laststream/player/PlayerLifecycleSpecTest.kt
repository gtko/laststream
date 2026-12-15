package app.laststream.player

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Conformité de la machine d'états du lecteur au modèle formel TLA+ (prouvé par TLC en CI) :
 * @spec PlayerLifecycle  (services/core/spec/player-lifecycle/PlayerLifecycle.tla)
 *
 * La table ci-dessous est une COPIE EXPLICITE des actions du .tla (Load, FileLoaded, Pause, Resume, Seek, BufferStall,
 * BufferOk, Eof, Fail, Stop, Release). Toute transition absente est interdite. Si le .tla change, cette table change.
 */
class PlayerLifecycleSpecTest {
    private companion object {
        val L = LifecyclePhase.entries.filter { it != LifecyclePhase.Released }.toSet()
        private fun p(vararg ph: LifecyclePhase) = ph.toSet()

        // (événement) -> (phase de départ -> phase d'arrivée), exactement les gardes du .tla.
        val table: Map<LifecycleEvent, Map<LifecyclePhase, LifecyclePhase>> = mapOf(
            LifecycleEvent.Load to L.associateWith { LifecyclePhase.Loading },
            LifecycleEvent.FileLoaded to mapOf(LifecyclePhase.Loading to LifecyclePhase.Playing),
            LifecycleEvent.Pause to p(LifecyclePhase.Playing, LifecyclePhase.Buffering).associateWith { LifecyclePhase.Paused },
            LifecycleEvent.Resume to mapOf(LifecyclePhase.Paused to LifecyclePhase.Playing),
            LifecycleEvent.Seek to mapOf(
                LifecyclePhase.Playing to LifecyclePhase.Buffering,
                LifecyclePhase.Buffering to LifecyclePhase.Buffering,
                LifecyclePhase.Paused to LifecyclePhase.Paused,
            ),
            LifecycleEvent.BufferStall to mapOf(LifecyclePhase.Playing to LifecyclePhase.Buffering),
            LifecycleEvent.BufferOk to mapOf(LifecyclePhase.Buffering to LifecyclePhase.Playing),
            LifecycleEvent.Eof to p(LifecyclePhase.Playing, LifecyclePhase.Paused, LifecyclePhase.Buffering).associateWith { LifecyclePhase.Ended },
            LifecycleEvent.Fail to p(LifecyclePhase.Loading, LifecyclePhase.Playing, LifecyclePhase.Paused, LifecyclePhase.Buffering)
                .associateWith { LifecyclePhase.Error },
            LifecycleEvent.Stop to L.associateWith { LifecyclePhase.Idle },
            LifecycleEvent.Release to L.associateWith { LifecyclePhase.Released },
        )
    }

    @Test
    fun toutesLesTransitionsAutoriseesEtSeulementElles() {
        for (phase in LifecyclePhase.entries) for (event in LifecycleEvent.entries) {
            assertEquals(table.getValue(event)[phase], PlayerLifecycle.nextState(phase, event), "$phase + $event")
        }
    }

    @Test
    fun aucuneActionApresRelease() {
        for (event in LifecycleEvent.entries) assertNull(PlayerLifecycle.nextState(LifecyclePhase.Released, event), "Released + $event")
        val tracker = LifecycleTracker()
        tracker.fire(LifecycleEvent.Release)
        for (event in LifecycleEvent.entries) assertNull(tracker.fire(event))
        assertEquals(LifecyclePhase.Released, tracker.phase)
    }

    @Test
    fun erreurNeSortQuePar_loadStopRelease() {
        for (event in LifecycleEvent.entries) {
            val next = PlayerLifecycle.nextState(LifecyclePhase.Error, event)
            assertTrue(next == null || next in setOf(LifecyclePhase.Loading, LifecyclePhase.Idle, LifecyclePhase.Released), "Error + $event -> $next")
        }
        val tracker = LifecycleTracker()
        tracker.fire(LifecycleEvent.Load)
        tracker.fire(LifecycleEvent.Fail)
        assertNull(tracker.fire(LifecycleEvent.Resume))
        assertNull(tracker.fire(LifecycleEvent.FileLoaded))
        assertEquals(LifecyclePhase.Error, tracker.phase)
        assertEquals(LifecyclePhase.Loading, tracker.fire(LifecycleEvent.Load))
        assertEquals(LifecyclePhase.Playing, tracker.fire(LifecycleEvent.FileLoaded))
    }

    @Test
    fun lectureSeulementApresUnChargement() {
        val tracker = LifecycleTracker()
        assertNull(tracker.fire(LifecycleEvent.Resume))
        assertNull(tracker.fire(LifecycleEvent.FileLoaded))
        assertEquals(LifecyclePhase.Idle, tracker.phase)
        for (phase in LifecyclePhase.entries) for (event in LifecycleEvent.entries) {
            if (PlayerLifecycle.nextState(phase, event) == LifecyclePhase.Playing) {
                assertTrue(phase in setOf(LifecyclePhase.Loading, LifecyclePhase.Paused, LifecyclePhase.Buffering), "$phase + $event")
            }
        }
    }

    @Test
    fun parcoursNominal() {
        val tracker = LifecycleTracker()
        val steps = listOf(
            LifecycleEvent.Load to LifecyclePhase.Loading,
            LifecycleEvent.FileLoaded to LifecyclePhase.Playing,
            LifecycleEvent.BufferStall to LifecyclePhase.Buffering,
            LifecycleEvent.BufferOk to LifecyclePhase.Playing,
            LifecycleEvent.Pause to LifecyclePhase.Paused,
            LifecycleEvent.Seek to LifecyclePhase.Paused,
            LifecycleEvent.Resume to LifecyclePhase.Playing,
            LifecycleEvent.Eof to LifecyclePhase.Ended,
            LifecycleEvent.Load to LifecyclePhase.Loading, // une seule source : un nouveau load remplace la précédente
            LifecycleEvent.Stop to LifecyclePhase.Idle,
            LifecycleEvent.Release to LifecyclePhase.Released,
        )
        for ((event, expected) in steps) assertEquals(expected, tracker.fire(event), "$event")
    }
}
