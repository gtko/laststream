package app.laststream.player

// Machine d'états du cycle de vie du lecteur : logique pure, partagée par les deux moteurs.
// Modèle formel vérifié par TLC : services/core/spec/player-lifecycle/PlayerLifecycle.tla (même table de transitions).
// Toute modification de la table doit être faite dans le .tla ET dans PlayerLifecycleSpecTest.

enum class LifecyclePhase { Idle, Loading, Playing, Paused, Buffering, Ended, Error, Released }

enum class LifecycleEvent { Load, FileLoaded, Pause, Resume, Seek, BufferStall, BufferOk, Eof, Fail, Stop, Release }

object PlayerLifecycle {
    /** Phase suivante, ou null si l'événement est interdit dans cette phase (il laisse alors la phase inchangée). */
    fun nextState(phase: LifecyclePhase, event: LifecycleEvent): LifecyclePhase? {
        if (phase == LifecyclePhase.Released) return null // aucune action après release
        return when (event) {
            LifecycleEvent.Load -> LifecyclePhase.Loading
            LifecycleEvent.Stop -> LifecyclePhase.Idle
            LifecycleEvent.Release -> LifecyclePhase.Released
            LifecycleEvent.FileLoaded -> if (phase == LifecyclePhase.Loading) LifecyclePhase.Playing else null
            LifecycleEvent.Pause -> if (phase == LifecyclePhase.Playing || phase == LifecyclePhase.Buffering) LifecyclePhase.Paused else null
            LifecycleEvent.Resume -> if (phase == LifecyclePhase.Paused) LifecyclePhase.Playing else null
            LifecycleEvent.Seek -> when (phase) {
                LifecyclePhase.Playing, LifecyclePhase.Buffering -> LifecyclePhase.Buffering
                LifecyclePhase.Paused -> LifecyclePhase.Paused
                else -> null
            }
            LifecycleEvent.BufferStall -> if (phase == LifecyclePhase.Playing) LifecyclePhase.Buffering else null
            LifecycleEvent.BufferOk -> if (phase == LifecyclePhase.Buffering) LifecyclePhase.Playing else null
            LifecycleEvent.Eof -> when (phase) {
                LifecyclePhase.Playing, LifecyclePhase.Paused, LifecyclePhase.Buffering -> LifecyclePhase.Ended
                else -> null
            }
            LifecycleEvent.Fail -> when (phase) {
                LifecyclePhase.Loading, LifecyclePhase.Playing, LifecyclePhase.Paused, LifecyclePhase.Buffering -> LifecyclePhase.Error
                else -> null
            }
        }
    }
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
