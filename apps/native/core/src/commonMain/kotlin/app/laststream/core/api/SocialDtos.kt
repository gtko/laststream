package app.laststream.core.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// Formes JSON de l'API sociale (`/user/social/…`) et des salons (`/party`, WebSocket `/party/:id/ws`) de services/core.
// Source de vérité : packages/protocol/src/social.ts et party.ts (vérifiées par SocialContractTest).

@Serializable
data class HandleDto(val name: String, val tag: String, val full: String = "")

@Serializable
data class CustomStatusDto(val emoji: String? = null, val text: String? = null, val expiresAt: Long? = null)

@Serializable
data class WatchingDto(
    val type: String,
    val tmdbId: Long,
    val imdbId: String? = null,
    val title: String = "",
    val season: Int? = null,
    val episode: Int? = null,
    val poster: String? = null,
    val pos: Double? = null,
    val duration: Double? = null,
    val paused: Boolean = false,
    val at: Long? = null,
    val movedAt: Long? = null,
)

@Serializable
data class FriendViewDto(
    val pid: String,
    val handle: HandleDto,
    val avatarColor: String = "",
    val avatar: String? = null,
    val customStatus: CustomStatusDto? = null,
    val status: String = "offline",
    val watching: WatchingDto? = null,
    val lastSeen: Long? = null,
    val household: Boolean = false,
    val favorite: Boolean = false,
    val nickname: String? = null,
    val muted: Boolean = false,
    val hideActivity: Boolean? = null,
)

@Serializable
data class FriendRequestDto(val pid: String, val handle: HandleDto, val avatarColor: String = "", val avatar: String? = null, val createdAt: Long = 0)

@Serializable
data class FriendsResponseDto(
    val friends: List<FriendViewDto> = emptyList(),
    val household: List<FriendViewDto> = emptyList(),
    val incoming: List<FriendRequestDto> = emptyList(),
    val outgoing: List<FriendRequestDto> = emptyList(),
)

/** `POST /social/requests` : `{ request }` (201) ou `{ friend }` (200, demande croisée). */
@Serializable
data class RequestOutcomeDto(val request: FriendRequestDto? = null, val friend: FriendViewDto? = null)

@Serializable
data class HandleWriteDto(val handle: String)

@Serializable
data class SocialMeDto(val pid: String, val handle: HandleDto, val status: String = "online", val avatarColor: String = "", val avatar: String? = null)

@Serializable
data class StatusWriteDto(val status: String)

@Serializable
data class RelationWriteDto(val favorite: Boolean? = null)

@Serializable
data class ProfileBannerDto(val tmdbId: Long, val type: String, val backdrop: String = "", val title: String = "", val posY: Double? = null)

@Serializable
data class ProfileFavoriteDto(val tmdbId: Long, val type: String, val title: String = "", val poster: String? = null)

@Serializable
data class ProfileStatsDto(val hoursWatched: Double? = null, val notes: Int? = null, val friends: Int = 0)

@Serializable
data class SocialProfileDto(
    val pid: String,
    val handle: HandleDto,
    val avatarColor: String = "",
    val avatar: String? = null,
    val bio: String? = null,
    val customStatus: CustomStatusDto? = null,
    val banner: ProfileBannerDto? = null,
    val favorites: List<ProfileFavoriteDto> = emptyList(),
    val stats: ProfileStatsDto = ProfileStatsDto(),
    val friendSince: Long? = null,
    val commonTitles: Int? = null,
    val mutualFriends: Int? = null,
    val tagChangeableAt: Long? = null,
)

@Serializable
data class MediaRefDto(val type: String, val tmdbId: Long, val season: Int? = null, val episode: Int? = null)

@Serializable
data class TitleRefDto(val type: String, val tmdbId: Long, val title: String = "", val poster: String? = null, val year: Int? = null, val rating: Double? = null)

@Serializable
data class PartyRefDto(val partyId: String, val title: String = "")

@Serializable
data class ReactionDto(val emoji: String, val count: Int = 0, val mine: Boolean = false)

@Serializable
data class MessageDto(
    val id: String,
    val conv: String = "",
    val from: String = "",
    val to: String? = null,
    val kind: String = "text",
    val body: String = "",
    val title: TitleRefDto? = null,
    val party: PartyRefDto? = null,
    val reactions: List<ReactionDto> = emptyList(),
    val replyTo: String? = null,
    val createdAt: Long = 0,
    val readAt: Long? = null,
)

@Serializable
data class GroupInfoDto(val id: String, val name: String = "", val ownerPid: String = "", val members: List<FriendViewDto> = emptyList())

/** Conversation directe (`pid`, `handle`) ou de groupe (`group`). */
@Serializable
data class ConversationDto(
    val conv: String,
    val last: MessageDto? = null,
    val unread: Int = 0,
    val pid: String? = null,
    val handle: HandleDto? = null,
    val avatarColor: String? = null,
    val group: GroupInfoDto? = null,
)

@Serializable
data class ConversationsDto(val conversations: List<ConversationDto> = emptyList())

@Serializable
data class MessagesDto(val messages: List<MessageDto> = emptyList())

@Serializable
data class MessageEnvelopeDto(val message: MessageDto)

@Serializable
data class NewMessageDto(val kind: String = "text", val body: String)

@Serializable
data class NoteAuthorDto(val pid: String, val handle: HandleDto, val avatarColor: String = "", val avatar: String? = null)

@Serializable
data class FriendNoteDto(
    val id: String,
    val author: NoteAuthorDto,
    val pos: Double = 0.0,
    val kind: String = "text",
    val body: String = "",
    val createdAt: Long = 0,
    val media: MediaRefDto? = null,
    val hidden: Boolean? = null,
)

@Serializable
data class FriendNotesDto(val notes: List<FriendNoteDto> = emptyList())

@Serializable
data class HistoryItemDto(
    val type: String,
    val tmdbId: Long,
    val title: String? = null,
    val poster: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val pos: Double = 0.0,
    val duration: Double? = null,
    val watched: Boolean = false,
    val updatedAt: Long = 0,
)

@Serializable
data class HistoryDto(val items: List<HistoryItemDto> = emptyList())

@Serializable
data class ActivityMediaDto(val type: String, val tmdbId: Long, val title: String = "", val poster: String? = null, val season: Int? = null, val episode: Int? = null)

@Serializable
data class ActivityItemDto(
    val id: String,
    val pid: String,
    val handle: HandleDto,
    val avatarColor: String = "",
    val avatar: String? = null,
    val kind: String,
    val media: ActivityMediaDto,
    val rating: Double? = null,
    val at: Long = 0,
)

@Serializable
data class ActivityDto(val items: List<ActivityItemDto> = emptyList())

@Serializable
data class HomeFriendDto(val pid: String, val handle: HandleDto, val avatarColor: String = "", val avatar: String? = null, val nickname: String? = null)

@Serializable
data class HomeMediaDto(val type: String, val tmdbId: Long, val title: String? = null, val poster: String? = null, val season: Int? = null, val episode: Int? = null)

@Serializable
data class HomeWatchingItemDto(
    val friend: HomeFriendDto,
    val media: HomeMediaDto,
    val pos: Double = 0.0,
    val duration: Double? = null,
    val finished: Boolean = false,
    val live: Boolean = false,
    val updatedAt: Long = 0,
)

@Serializable
data class HomeWatchingDto(val items: List<HomeWatchingItemDto> = emptyList())

@Serializable
data class EveningRecurrenceDto(val freq: String = "weekly", val interval: Int = 1, val until: Long? = null)

@Serializable
data class EveningGuestDto(val profile: HomeFriendDto, val response: String = "pending", val respondedAt: Long? = null)

@Serializable
data class EveningDto(
    val id: String,
    val seriesId: String? = null,
    val title: String = "",
    val startsAt: Long,
    val tz: String = "Europe/Paris",
    val host: HomeFriendDto,
    val isHost: Boolean = false,
    val myResponse: String? = null,
    val guests: List<EveningGuestDto> = emptyList(),
    val recurrence: EveningRecurrenceDto? = null,
    val status: String = "scheduled",
    val overridden: Boolean = false,
    val party: PartyRefDto? = null,
)

@Serializable
data class EveningPageDto(val items: List<EveningDto> = emptyList(), val nextCursor: String? = null)

@Serializable
data class CreateEveningDto(val title: String, val startsAt: Long, val tz: String, val guests: List<String>, val recurrence: EveningRecurrenceDto? = null)

@Serializable
data class EveningResponseWriteDto(val response: String)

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
