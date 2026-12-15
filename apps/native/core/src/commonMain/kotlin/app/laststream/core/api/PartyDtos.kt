package app.laststream.core.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// Formes JSON des salons de watch party (`/party`, WebSocket `/party/:id/ws`) de services/core.
// Source de vérité : packages/protocol/src/party.ts (vérifiée par SocialContractTest).

// ---------- Salons (REST /party) ----------

@Serializable
data class PartyMediaDto(val type: String, val tmdbId: Long? = null, val imdbId: String? = null, val season: Int? = null, val episode: Int? = null)

@Serializable
data class FingerprintDto(val fileName: String? = null, val size: Long? = null, val hash: String? = null)

@Serializable
data class RoomInfoDto(
    val id: String,
    val visibility: String = "private",
    val title: String = "",
    val poster: String? = null,
    val language: String? = null,
    val media: PartyMediaDto,
    val fingerprint: FingerprintDto? = null,
    val host: String = "",
    val participants: Int = 0,
    val maxParticipants: Int = 20,
    val createdAt: Long = 0,
)

@Serializable
data class RoomEnvelopeDto(val room: RoomInfoDto)

@Serializable
data class PartyListItemDto(
    val id: String,
    val title: String = "",
    val poster: String? = null,
    val language: String? = null,
    val mediaType: String = "movie",
    val host: String = "",
    val participants: Int = 0,
    val maxParticipants: Int = 20,
    val createdAt: String = "",
)

@Serializable
data class PartyListDto(val rooms: List<PartyListItemDto> = emptyList(), val nextCursor: String? = null)

/** Média du corps de création : les champs inconnus sont omis (le serveur refuse `null`). */
@Serializable
data class CreatePartyMediaDto(val type: String, val tmdbId: Long? = null, val imdbId: String? = null, val season: Int? = null, val episode: Int? = null)

@Serializable
data class CreatePartyDto(
    val profileId: String,
    val visibility: String,
    val title: String,
    val poster: String? = null,
    val language: String? = null,
    val media: CreatePartyMediaDto,
)

@Serializable
data class ProfileIdDto(val profileId: String)

@Serializable
data class InviteLinkWriteDto(val profileId: String, val rotate: Boolean = false)

@Serializable
data class PidDto(val pid: String)

@Serializable
data class JoinTicketDto(val ticket: String, val expiresAt: String = "", val wsPath: String, val room: RoomInfoDto? = null)

@Serializable
data class PartyInviteDto(val token: String, val expiresAt: String = "")

// ---------- WebSocket du salon (`ServerMessage`, `ClientMessage`) ----------

@Serializable
data class PlaybackStateDto(val playing: Boolean = false, val pos: Double = 0.0, val at: Long = 0, val rev: Long = 0)

@Serializable
data class ParticipantDto(
    val username: String,
    val avatarColor: String = "",
    val avatar: String? = null,
    val host: Boolean = false,
    val muted: Boolean = false,
    val joinedAt: Long = 0,
    val peerId: String = "",
    val guest: Boolean? = null,
    val ready: Boolean = false,
    val quality: String? = null,
    val status: String = "searching",
)

@Serializable
data class ChatLineDto(val id: String, val from: String = "", val text: String = "", val at: Long = 0, val pos: Double? = null)

@Serializable
data class PartySettingsDto(val control: String = "all", val waitLate: String = "always", val reactions: String = "float")

@Serializable
data class YouDto(val username: String, val host: Boolean = false, val muted: Boolean = false, val peerId: String = "")

/** Trame serveur, champs de tous les types (discriminée par `t`) : seuls ceux du type reçu sont remplis. */
@Serializable
data class ServerFrameDto(
    val t: String,
    val you: YouDto? = null,
    val room: RoomInfoDto? = null,
    val state: PlaybackStateDto? = null,
    val serverTime: Long? = null,
    val participants: List<ParticipantDto>? = null,
    val chat: List<ChatLineDto>? = null,
    val settings: PartySettingsDto? = null,
    val countdownAt: Long? = null,
    val c: Long? = null,
    val s: Long? = null,
    val by: String? = null,
    val media: PartyMediaDto? = null,
    val participant: ParticipantDto? = null,
    val user: String? = null,
    val line: ChatLineDto? = null,
    val emoji: String? = null,
    val at: Long? = null,
    val pos: Double? = null,
    val ready: Boolean? = null,
    val quality: String? = null,
    val status: String? = null,
    val kind: String? = null,
    val delta: Double? = null,
    val muted: Boolean? = null,
    val messageId: String? = null,
    val who: List<String>? = null,
    val code: String? = null,
    val reason: String? = null,
    val vote: JsonElement? = null,
)

/** Trame client : `ping`, `sync`, `ctl`, `chat`, `react`, `ready`, `status`, `start` (`ClientMessage`). */
@Serializable
data class ClientFrameDto(
    val t: String,
    val c: Long? = null,
    val action: String? = null,
    val pos: Double? = null,
    val text: String? = null,
    val emoji: String? = null,
    val ready: Boolean? = null,
    val quality: String? = null,
    val status: String? = null,
    val countdown: Int? = null,
)

/** Ticket du canal social temps réel (`POST /social/live-ticket`). */
@Serializable
data class LiveTicketDto(val wsPath: String)
