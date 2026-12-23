package app.laststream.core.model

import kotlinx.serialization.Serializable

// Watch party : formes de domaine du protocole des salons (packages/protocol/src/party.ts). Le salon ne transporte
// jamais de lien de lecture : seulement l'identité du titre ; chaque participant résout sa propre source.

@Serializable
enum class PartyVisibility { Private, Public }

/** Titre lu par le salon (`PartyMedia`). */
@Serializable
data class PartyMedia(
    val type: MediaType,
    val tmdbId: String? = null,
    val imdbId: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
)

/** Vue publique d'un salon (`RoomInfo`, ligne de `GET /party`). */
@Serializable
data class PartyRoom(
    val id: String,
    val title: String,
    val host: String,
    val media: PartyMedia,
    val visibility: PartyVisibility = PartyVisibility.Private,
    val posterUrl: String? = null,
    val language: String? = null,
    val participants: Int = 0,
    val maxParticipants: Int = 20,
    val createdAt: Long = 0,
) {
    /** Il reste au moins une place. */
    val hasRoom: Boolean get() = participants < maxParticipants
}

/** Création d'un salon (`POST /party`). */
@Serializable
data class NewParty(
    val title: TitleSummary,
    val visibility: PartyVisibility = PartyVisibility.Private,
    val season: Int? = null,
    val episode: Int? = null,
    val language: String? = null,
)

/** Préparation déclarée par un participant (`PrepStatus`). */
@Serializable
enum class PrepStatus { Searching, Ready, Buffering }

@Serializable
data class PartyParticipant(
    val name: String,
    val avatarColor: String,
    val host: Boolean = false,
    val muted: Boolean = false,
    val guest: Boolean = false,
    val ready: Boolean = false,
    val quality: String? = null,
    val status: PrepStatus = PrepStatus.Searching,
    val joinedAt: Long = 0,
)

/** Ligne de chat (`ChatLine`) ; [pos] : position du film à l'envoi, si connue. */
@Serializable
data class PartyChatLine(val id: String, val from: String, val text: String, val at: Long, val pos: Double? = null)

/** Position de lecture [pos] (s) à l'instant serveur [at] (ms) ; [rev] croît à chaque changement (`PlaybackState`). */
@Serializable
data class PartyPlayback(val playing: Boolean = false, val pos: Double = 0.0, val at: Long = 0, val rev: Long = 0)

@Serializable
enum class PartyControl { All, Host }

@Serializable
enum class PartyWaitLate { Off, TenSeconds, Always }

@Serializable
enum class PartyReactionMode { Float, Discreet, Off }

/** Réglages du salon (`PartySettings`, défauts `DEFAULT_SETTINGS`). */
@Serializable
data class PartySettings(
    val control: PartyControl = PartyControl.All,
    val waitLate: PartyWaitLate = PartyWaitLate.Always,
    val reactions: PartyReactionMode = PartyReactionMode.Float,
)

/** État de la connexion au salon (`ClientStatus`). */
@Serializable
enum class PartyLink { Idle, Connecting, Open, Reconnecting, Closed }

/** Fin de séance (`EndReason`) : codes de fermeture 4000-4012 et refus de connexion. */
@Serializable
enum class PartyEnd { Ended, Expired, Kicked, Banned, Replaced, Full, NameTaken, NameChanged, Closed, Failed }

/** Événement lisible (`EventKind`). */
@Serializable
enum class PartyNoticeKind { Pause, Play, Seek, Join, Leave }

@Serializable
data class PartyNotice(val kind: PartyNoticeKind, val by: String, val pos: Double, val delta: Double? = null)

@Serializable
data class PartyReaction(val by: String, val emoji: String, val at: Long)

/** Tout ce qu'un écran voit d'un salon rejoint. Réduit par `reduceParty` à partir des [PartyEvent]. */
@Serializable
data class PartyState(
    val roomId: String,
    val link: PartyLink = PartyLink.Idle,
    val room: PartyRoom? = null,
    val me: String? = null,
    val participants: List<PartyParticipant> = emptyList(),
    val chat: List<PartyChatLine> = emptyList(),
    val playback: PartyPlayback? = null,
    val settings: PartySettings = PartySettings(),
    val countdownAt: Long? = null,
    /** Décalage horloge locale → serveur (ms) : instant serveur ≈ maintenant + offset. */
    val clockOffsetMs: Long = 0,
    val end: PartyEnd? = null,
    val reactions: List<PartyReaction> = emptyList(),
    val lastNotice: PartyNotice? = null,
    val waitingFor: List<String> = emptyList(),
    val error: String? = null,
) {
    /** Le profil local est l'hôte du salon. */
    val amHost: Boolean get() = participants.any { it.host && it.name == me }

    /** Le profil local peut piloter la lecture (réglage `control`). */
    val canControl: Boolean get() = settings.control == PartyControl.All || amHost
}

/** Messages du serveur (`ServerMessage`) traduits en domaine, plus les changements de connexion et d'horloge. */
sealed interface PartyEvent {
    data class Welcome(
        val me: String,
        val room: PartyRoom,
        val playback: PartyPlayback,
        val participants: List<PartyParticipant>,
        val chat: List<PartyChatLine>,
        val settings: PartySettings = PartySettings(),
        val countdownAt: Long? = null,
    ) : PartyEvent
    data class State(val playback: PartyPlayback, val by: String) : PartyEvent
    data class Media(val media: PartyMedia, val playback: PartyPlayback, val title: String? = null, val posterUrl: String? = null) : PartyEvent
    data class Join(val participant: PartyParticipant) : PartyEvent
    data class Leave(val user: String) : PartyEvent
    data class Chat(val line: PartyChatLine) : PartyEvent
    data class React(val reaction: PartyReaction) : PartyEvent
    data class Settings(val settings: PartySettings) : PartyEvent
    data class Prep(val user: String, val ready: Boolean, val quality: String?, val status: PrepStatus) : PartyEvent
    data class Countdown(val at: Long?) : PartyEvent
    data class Notice(val notice: PartyNotice) : PartyEvent
    data class Muted(val user: String, val muted: Boolean) : PartyEvent
    data class Host(val user: String) : PartyEvent
    data class Removed(val messageId: String) : PartyEvent
    data class Wait(val who: List<String>) : PartyEvent
    data class Error(val code: String) : PartyEvent
    data class Ended(val reason: PartyEnd) : PartyEvent
    data class Link(val link: PartyLink) : PartyEvent
    data class Clock(val offsetMs: Long) : PartyEvent
}
