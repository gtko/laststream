package app.laststream.core.model

import kotlinx.serialization.Serializable

// Social (amis, présence, messages, notes, activité, soirées) : formes de domaine de l'API /user/social de services/core
// (packages/protocol/src/social.ts), simplifiées pour l'affichage. Remplies par core.data, affichées par ui.screens.social.

/** Statut tel qu'un autre profil le voit (`SeenStatus`) : `Offline` remplace l'invisible. */
@Serializable
enum class PresenceStatus { Online, Away, Dnd, Offline }

/** Statut choisi par le profil agissant (`Status`). */
@Serializable
enum class MyStatus { Online, Away, Dnd, Invisible }

/** Identifiant public `Nom#TAG`. */
@Serializable
data class Handle(val name: String, val tag: String) {
    val full: String get() = "$name#$tag"
}

/** Titre en cours d'un ami (`Watching`) : position absente quand il ne la partage pas. */
@Serializable
data class FriendWatching(
    val title: TitleSummary,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double? = null,
    val durationSec: Double? = null,
    val paused: Boolean = false,
)

/** Ami ou membre du foyer (`FriendView`). */
@Serializable
data class Friend(
    val pid: String,
    val handle: Handle,
    val avatarColor: String,
    val status: PresenceStatus = PresenceStatus.Offline,
    val avatar: String? = null,
    val statusEmoji: String? = null,
    val statusText: String? = null,
    val watching: FriendWatching? = null,
    val lastSeen: Long? = null,
    val household: Boolean = false,
    val favorite: Boolean = false,
    val nickname: String? = null,
    val muted: Boolean = false,
) {
    /** Nom affiché : le surnom posé par le profil agissant, sinon le nom du handle. */
    val displayName: String get() = nickname?.takeIf { it.isNotBlank() } ?: handle.name

    /** Regarde quelque chose en ce moment (et n'est pas hors ligne). */
    val isWatching: Boolean get() = watching != null && status != PresenceStatus.Offline
}

/** Demande d'ami reçue ([incoming]) ou envoyée. */
@Serializable
data class FriendRequest(val pid: String, val handle: Handle, val avatarColor: String, val createdAt: Long, val incoming: Boolean, val avatar: String? = null)

/** Amis, foyer et demandes (`GET /social/friends`). */
@Serializable
data class FriendsSnapshot(
    val friends: List<Friend> = emptyList(),
    val household: List<Friend> = emptyList(),
    val incoming: List<FriendRequest> = emptyList(),
    val outgoing: List<FriendRequest> = emptyList(),
) {
    /** Amis puis foyer, chaque profil une seule fois (`circleOf` du web). */
    val circle: List<Friend> get() = (friends + household).distinctBy { it.pid }
}

/** Profil social agissant (`GET /social/me`). */
@Serializable
data class SocialMe(val pid: String, val handle: Handle, val status: MyStatus, val avatarColor: String, val custom: CustomStatus? = null, val avatar: String? = null)

/** Statut personnalisé (`customStatus`) : emoji, texte (60 caractères au plus), échéance d'effacement (ms) ou aucune. */
@Serializable
data class CustomStatus(val emoji: String = "", val text: String = "", val expiresAt: Long? = null)

/** Profil social étendu (`SocialProfile`) : bannière, bio, favoris et chiffres. */
@Serializable
data class SocialProfile(
    val pid: String,
    val handle: Handle,
    val avatarColor: String,
    val bio: String? = null,
    val statusEmoji: String? = null,
    val statusText: String? = null,
    val statusExpiresAt: Long? = null,
    val bannerUrl: String? = null,
    val favorites: List<TitleSummary> = emptyList(),
    val hoursWatched: Int? = null,
    val notes: Int? = null,
    val friends: Int = 0,
    val friendSince: Long? = null,
    val commonTitles: Int? = null,
    val mutualFriends: Int? = null,
    /** Avatar illustré (`col:…`, `dicebear:…`), null pour l'initiale. */
    val avatar: String? = null,
)

/** Genre d'un message (`MessageKind`). */
@Serializable
enum class MessageKind { Text, Title, Moment, Party, Poll }

/** Message d'une conversation (`Message`). [title] : titre partagé ; [partyId] : invitation à un salon. */
@Serializable
data class ChatMessage(
    val id: String,
    val conv: String,
    val fromPid: String,
    val mine: Boolean,
    val kind: MessageKind,
    val body: String,
    val createdAt: Long,
    val title: TitleSummary? = null,
    val partyId: String? = null,
    val partyTitle: String? = null,
)

/** Conversation directe (`dm:<pid>`) ou de groupe (`g:<id>`). */
@Serializable
data class Conversation(
    val id: String,
    val title: String,
    val avatarColor: String,
    val unread: Int = 0,
    val peerPid: String? = null,
    val group: Boolean = false,
    val last: ChatMessage? = null,
)

/** Note posée sur un titre à un instant (`FriendNote`). [hidden] : masquée par l'anti-spoiler. */
@Serializable
data class FriendNote(
    val id: String,
    val authorName: String,
    val authorColor: String,
    val positionSec: Double,
    val emoji: Boolean,
    val body: String,
    val createdAt: Long,
    val title: TitleSummary? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val hidden: Boolean = false,
    /** Profil auteur (pid social) : la note est à soi quand c'est le profil actif. */
    val authorPid: String? = null,
)

/** Titre visé par les notes horodatées du lecteur (`MediaRef` : film, ou épisode d'une série). */
@Serializable
data class NoteTarget(val type: MediaType, val tmdbId: String, val season: Int? = null, val episode: Int? = null)

/** Genre d'événement d'activité (`ActivityKind`). */
@Serializable
enum class ActivityKind { Started, Finished, Rated, Noted, Favorited, Listed }

/** Événement d'activité d'un ami (`ActivityItem`). */
@Serializable
data class ActivityEntry(
    val id: String,
    val pid: String,
    val name: String,
    val avatarColor: String,
    val kind: ActivityKind,
    val title: TitleSummary,
    val at: Long,
    val season: Int? = null,
    val episode: Int? = null,
    val rating: Double? = null,
    val avatar: String? = null,
)

/** Réponse à une soirée (`EveningResponse`). */
@Serializable
enum class EveningResponse { Pending, Yes, Maybe, No }

/** Liste de soirées demandée (`EveningScope`). */
@Serializable
enum class EveningScope { Upcoming, Past, Invites }

@Serializable
data class EveningGuest(val pid: String, val name: String, val avatarColor: String, val response: EveningResponse, val avatar: String? = null)

/** Soirée planifiée (`Evening`). [weeklyInterval] : 1 chaque semaine, 2 une semaine sur deux, null sans récurrence. */
@Serializable
data class Evening(
    val id: String,
    val title: String,
    val startsAt: Long,
    val tz: String,
    val hostPid: String,
    val hostName: String,
    val hostColor: String,
    val isHost: Boolean,
    val myResponse: EveningResponse? = null,
    val guests: List<EveningGuest> = emptyList(),
    val cancelled: Boolean = false,
    val weeklyInterval: Int? = null,
    val partyId: String? = null,
) {
    /** Invités qui ont dit oui. */
    val going: Int get() = guests.count { it.response == EveningResponse.Yes }
}

/** Corps de création d'une soirée (`CreateEveningBody`). */
@Serializable
data class NewEvening(val title: String, val startsAt: Long, val tz: String, val guests: List<String>, val weeklyInterval: Int? = null)

/** Coup de cœur d'un ami sur un titre (`/home/recommendations`) : [word] est son mot, entre guillemets sous l'affiche. */
@Serializable
data class FriendReco(val friend: Friend, val title: TitleSummary, val word: String, val createdAt: Long)

/** Progression récente d'un ami sur un titre (`/home/watching`) : rangée « Tes amis regardent » de l'accueil. */
@Serializable
data class FriendWatch(
    val friend: Friend,
    val title: TitleSummary,
    val updatedAt: Long,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double = 0.0,
    val durationSec: Double? = null,
    val finished: Boolean = false,
    val live: Boolean = false,
)
