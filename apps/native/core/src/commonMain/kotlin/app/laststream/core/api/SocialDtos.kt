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

/** Corps de `POST /user/social/notes`. */
@Serializable
data class NoteWriteDto(val type: String, val tmdbId: Long, val season: Int? = null, val episode: Int? = null, val pos: Double, val kind: String, val body: String)

/** Réponse `{ buckets }` de `GET /user/social/notes/heatmap`. */
@Serializable
data class NoteHeatmapDto(val buckets: List<Int> = emptyList())

/** Réponse `{ note }` de `POST /user/social/notes`. */
@Serializable
data class NoteReplyDto(val note: FriendNoteDto)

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

/** Coup de cœur d'un ami (`HomeRecommendation`) : un mot de 1 à 140 caractères sur un titre. */
@Serializable
data class HomeRecommendationDto(val friend: HomeFriendDto, val media: HomeMediaDto, val word: String = "", val createdAt: Long = 0)

/** `GET /home/recommendations` (`HomeRecommendationsResponse`) : [next] est le `before` de la page suivante. */
@Serializable
data class HomeRecommendationsDto(val items: List<HomeRecommendationDto> = emptyList(), val next: Long? = null)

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
