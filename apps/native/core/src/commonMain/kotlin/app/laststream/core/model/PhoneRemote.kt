package app.laststream.core.model

// Télécommande par téléphone (web : remote/screen.ts, serveur : services/core/src/remote). L'écran affiche un QR code, le
// téléphone ouvre la page web de la télécommande ; le serveur relaie ses commandes, déjà vérifiées.

/** Code à scanner : en préparation, prêt, ou indisponible (serveur sans télécommande, réseau coupé). */
enum class PhoneRemoteStatus { Idle, Connecting, Ready, Unavailable, Failed }

/** Téléphone appairé à cet écran. */
data class PairedPhone(val id: String, val name: String, val online: Boolean)

/** [qrUrl] : adresse du QR code, null tant que le serveur n'a pas donné de clé (5 minutes, un seul usage). */
data class PhoneRemoteState(
    val status: PhoneRemoteStatus = PhoneRemoteStatus.Idle,
    val qrUrl: String? = null,
    val phones: List<PairedPhone> = emptyList(),
) {
    val anyOnline: Boolean get() = phones.any { it.online }
}

/** Touche de la télécommande dessinée sur le téléphone. */
enum class PhoneKey { Up, Down, Left, Right, Ok, Back }

/** Ce que demande un téléphone. */
sealed interface PhoneCommand {
    data class Press(val key: PhoneKey) : PhoneCommand
    data object Home : PhoneCommand
    data class Search(val query: String) : PhoneCommand

    /** Ouvre la fiche d'un titre sur l'écran ; [play] lance aussi la lecture. */
    data class Open(val type: MediaType, val id: String, val play: Boolean) : PhoneCommand

    /** Commandes du lecteur, sans effet s'il est fermé. */
    sealed interface Playback : PhoneCommand
    data object Toggle : Playback
    data object Play : Playback
    data object Pause : Playback
    data class SeekBy(val seconds: Double) : Playback
    data class SeekTo(val seconds: Double) : Playback

    /** [level] de 0 à 1. */
    data class Volume(val level: Double) : Playback
    data class Mute(val on: Boolean) : Playback
    data class AudioTrack(val id: String) : Playback

    /** [id] null : sous-titres coupés. */
    data class SubtitleTrack(val id: String?) : Playback
    data object NextEpisode : Playback
    data object Skip : Playback
    data object Stop : Playback
}

data class RemoteTrack(val id: String, val label: String, val on: Boolean)

/** État du lecteur montré sur le téléphone. */
data class RemotePlayerState(
    val title: String,
    val subtitle: String,
    val ready: Boolean,
    val paused: Boolean,
    val positionSec: Int,
    val durationSec: Int,
    val volume: Double,
    val muted: Boolean,
    val audio: List<RemoteTrack> = emptyList(),
    val subtitles: List<RemoteTrack> = emptyList(),
    val canNext: Boolean = false,
    val canSkip: Boolean = false,
)

/** Page affichée par l'écran, pour que le téléphone montre son champ de recherche ou ses commandes de lecture. */
enum class RemotePage { Home, Search, Other }

data class RemoteScreenState(val page: RemotePage, val player: RemotePlayerState? = null)
