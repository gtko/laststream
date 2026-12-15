package app.laststream.player.mpv

import app.laststream.player.LifecycleEvent

/**
 * Événement du cycle de vie déclenché par un changement de propriété mpv (suivi par [app.laststream.player.LifecycleTracker]).
 * Fonction pure, sans état ni appel natif : testable sans libmpv.
 */
internal object MpvLifecycleEvents {
    /**
     * @param name nom de la propriété mpv qui a changé
     * @param value valeur lue, utile pour `pause` (vrai = en pause) ; null si absente
     * @param buffering vrai si le lecteur attend des données, après réduction de la propriété
     * @return l'événement à tracer, ou null si la propriété n'entre pas dans le cycle de vie
     */
    fun eventFor(name: String, value: Boolean?, buffering: Boolean): LifecycleEvent? = when (name) {
        "pause" -> if (value == true) LifecycleEvent.Pause else LifecycleEvent.Resume
        "paused-for-cache", "seeking" -> if (buffering) LifecycleEvent.BufferStall else LifecycleEvent.BufferOk
        else -> null
    }
}
