package app.laststream.ui.screens.tv

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.model.TvChannel

/**
 * Séance de direct (apps/web/src/ui/player.ts `startStream`, `failover`, `zap`) : la chaîne en cours dans la liste du
 * zapping, le flux tenté (flux principal puis alternatives) et l'échec quand plus aucun flux ne reste.
 */
@Stable
internal class LiveSession(val list: List<TvChannel>, start: TvChannel) {
    var index by mutableIntStateOf(list.indexOfFirst { it.id == start.id }.coerceAtLeast(0)); private set
    var attempt by mutableIntStateOf(0); private set
    var failed by mutableStateOf(false); private set
    /** Compteur des chargements : chaque changement de flux ou de chaîne relance la lecture. */
    var token by mutableIntStateOf(0); private set

    val channel: TvChannel get() = list.getOrNull(index) ?: list.first()

    /** Adresse à lire, null si la chaîne n'a plus de flux à essayer. */
    val url: String? get() = channel.streams.getOrNull(attempt)?.url

    /** Échec du flux en cours : le suivant de la chaîne, sinon « Chaîne indisponible ». */
    fun fail() {
        if (attempt + 1 < channel.streams.size) {
            attempt++
            token++
        } else {
            failed = true
        }
    }

    /** Chaîne précédente (-1) ou suivante (+1), en boucle. */
    fun zap(delta: Int) {
        if (list.size < 2) return
        index = (index + delta).mod(list.size)
        attempt = 0
        failed = false
        token++
    }

    /** Relance la chaîne depuis son premier flux. */
    fun retry() {
        attempt = 0
        failed = false
        token++
    }
}
