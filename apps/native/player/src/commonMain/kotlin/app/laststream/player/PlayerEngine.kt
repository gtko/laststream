package app.laststream.player

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow

// Contrat du lecteur, commun à Android (libmpv, fil « lecteur Android ») et au bureau (libmpv par JNA, fil « lecteur bureau »).
// Les deux implémentations doivent respecter ce contrat ; on peut y AJOUTER des membres avec une implémentation par défaut.

enum class TrackKind { Audio, Subtitle, Video }

data class Track(
    val id: Int,
    val kind: TrackKind,
    val title: String? = null,
    val language: String? = null,
    val codec: String? = null,
    val default: Boolean = false,
    val forced: Boolean = false,
    val external: Boolean = false,
    val selected: Boolean = false,
)

data class PlayerState(
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val paused: Boolean = true,
    val buffering: Boolean = false,
    /** Mémoire tampon disponible devant la position, en secondes. */
    val bufferedAheadSec: Double = 0.0,
    val volume: Int = 100,
    val muted: Boolean = false,
    val speed: Double = 1.0,
    val tracks: List<Track> = emptyList(),
    /** Première image affichée. */
    val started: Boolean = false,
    val videoWidth: Int = 0,
    val videoHeight: Int = 0,
)

sealed interface PlayerEvent {
    data object Ended : PlayerEvent
    data class Error(val message: String) : PlayerEvent
}

data class LoadOptions(
    val startSec: Double = 0.0,
    val headers: Map<String, String> = emptyMap(),
    /** Langues préférées (ISO 639-1/2), dans l'ordre. */
    val audioLanguages: List<String> = emptyList(),
    val subtitleLanguages: List<String> = emptyList(),
    /** Appareil modeste (TV < 3 Go) : réglages de rendu allégés. */
    val lowEnd: Boolean = false,
)

interface PlayerEngine {
    val state: StateFlow<PlayerState>
    val events: SharedFlow<PlayerEvent>
    fun load(url: String, options: LoadOptions = LoadOptions())
    fun setPaused(paused: Boolean)
    fun seek(sec: Double)
    fun seekRelative(deltaSec: Double) = seek((state.value.positionSec + deltaSec).coerceAtLeast(0.0))
    fun setVolume(volume: Int)
    fun setMuted(muted: Boolean)
    fun setSpeed(speed: Double)
    /** id = null pour désactiver (sous-titres). */
    fun selectTrack(kind: TrackKind, id: Int?)
    fun addExternalSubtitle(url: String, title: String? = null, language: String? = null)
    fun stop()
    fun release()
}

expect fun createPlayerEngine(): PlayerEngine

/** Surface où l'image vidéo est dessinée, sous les commandes Compose. */
@Composable
expect fun VideoSurface(engine: PlayerEngine, modifier: Modifier = Modifier)
