package app.laststream.player

import app.laststream.player.LifecycleEvent.BufferOk
import app.laststream.player.LifecycleEvent.BufferStall
import app.laststream.player.LifecycleEvent.Eof
import app.laststream.player.LifecycleEvent.Fail
import app.laststream.player.LifecycleEvent.FileLoaded
import app.laststream.player.LifecycleEvent.Load
import app.laststream.player.LifecycleEvent.Pause
import app.laststream.player.LifecycleEvent.Release
import app.laststream.player.LifecycleEvent.Resume
import app.laststream.player.LifecycleEvent.Seek
import app.laststream.player.LifecycleEvent.Stop
import app.laststream.player.LifecyclePhase.Buffering
import app.laststream.player.LifecyclePhase.Ended
import app.laststream.player.LifecyclePhase.Error
import app.laststream.player.LifecyclePhase.Idle
import app.laststream.player.LifecyclePhase.Loading
import app.laststream.player.LifecyclePhase.Paused
import app.laststream.player.LifecyclePhase.Playing
import app.laststream.player.LifecyclePhase.Released

// Machine d'états du cycle de vie du lecteur : logique pure, partagée par les deux moteurs.
// Modèle formel vérifié par TLC : services/core/spec/player-lifecycle/PlayerLifecycle.tla (même table de transitions).
// Toute modification de la table doit être faite dans le .tla ET dans PlayerLifecycleSpecTest.

enum class LifecyclePhase { Idle, Loading, Playing, Paused, Buffering, Ended, Error, Released }

enum class LifecycleEvent { Load, FileLoaded, Pause, Resume, Seek, BufferStall, BufferOk, Eof, Fail, Stop, Release }

object PlayerLifecycle {
    private val live = LifecyclePhase.entries - Released
    private val active = listOf(Playing, Paused, Buffering)

    /** Table des transitions : pour chaque événement, phase de départ -> phase d'arrivée. Absent = interdit. */
    private val table: Map<LifecycleEvent, Map<LifecyclePhase, LifecyclePhase>> = mapOf(
        Load to live.associateWith { Loading },
        Stop to live.associateWith { Idle },
        Release to live.associateWith { Released },
        FileLoaded to mapOf(Loading to Playing),
        Pause to mapOf(Playing to Paused, Buffering to Paused),
        Resume to mapOf(Paused to Playing),
        Seek to mapOf(Playing to Buffering, Buffering to Buffering, Paused to Paused),
        BufferStall to mapOf(Playing to Buffering),
        BufferOk to mapOf(Buffering to Playing),
        Eof to active.associateWith { Ended },
        Fail to (active + Loading).associateWith { Error },
    )

    /** Phase suivante, ou null si l'événement est interdit dans cette phase (il laisse alors la phase inchangée). */
    fun nextState(phase: LifecyclePhase, event: LifecycleEvent): LifecyclePhase? = table[event]?.get(phase)
}

/** Suivi de la phase d'un moteur : un événement interdit est ignoré (la phase ne bouge pas). Sûr entre fils. */
class LifecycleTracker {
    @Volatile var phase: LifecyclePhase = LifecyclePhase.Idle
        private set

    /** Applique l'événement ; renvoie la nouvelle phase, ou null s'il est interdit (phase inchangée). */
    @Synchronized
    fun fire(event: LifecycleEvent): LifecyclePhase? {
        val next = PlayerLifecycle.nextState(phase, event) ?: return null
        phase = next
        return next
    }
}
