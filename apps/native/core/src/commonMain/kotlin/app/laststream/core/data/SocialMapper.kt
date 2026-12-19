package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.model.*
import app.laststream.core.tmdb.TmdbImages

// Traduction des formes JSON sociales et des salons (core.api) en domaine (core.model). Fonctions pures.

private const val NEUTRAL_COLOR = "#3b3750"
private val HEX_COLOR = Regex("^#[0-9a-fA-F]{3,8}$")

/** Couleur d'avatar : seulement une couleur hexadécimale, sinon une couleur neutre (`colorOf` du web). */
fun avatarColorOf(c: String?): String = c?.takeIf { HEX_COLOR.matches(it) } ?: NEUTRAL_COLOR

fun mediaTypeOf(type: String): MediaType = if (type == "series" || type == "tv") MediaType.Series else MediaType.Movie

fun mediaKindOf(type: MediaType): String = if (type == MediaType.Series) "series" else "movie"

fun HandleDto.toHandle() = Handle(name, tag)

fun presenceOf(s: String): PresenceStatus = when (s) {
    "online" -> PresenceStatus.Online
    "away" -> PresenceStatus.Away
    "dnd" -> PresenceStatus.Dnd
    else -> PresenceStatus.Offline
}

fun myStatusOf(s: String): MyStatus = when (s) {
    "away" -> MyStatus.Away
    "dnd" -> MyStatus.Dnd
    "invisible" -> MyStatus.Invisible
    else -> MyStatus.Online
}

fun MyStatus.wire(): String = name.lowercase()

internal fun mediaTitle(type: String, tmdbId: Long, name: String?, poster: String?) =
    TitleSummary(tmdbId.toString(), mediaTypeOf(type), name.orEmpty(), posterUrl = TmdbImages.medium(poster))

fun WatchingDto.toWatching() = FriendWatching(mediaTitle(type, tmdbId, title, poster).copy(imdbId = imdbId), season, episode, pos, duration, paused)

fun FriendViewDto.toFriend() = Friend(
    pid = pid, handle = handle.toHandle(), avatarColor = avatarColorOf(avatarColor), status = presenceOf(status), avatar = avatar,
    statusEmoji = customStatus?.emoji, statusText = customStatus?.text, watching = watching?.toWatching(), lastSeen = lastSeen,
    household = household, favorite = favorite, nickname = nickname, muted = muted,
)

fun FriendRequestDto.toRequest(incoming: Boolean) = FriendRequest(pid, handle.toHandle(), avatarColorOf(avatarColor), createdAt, incoming, avatar)

fun FriendsResponseDto.toSnapshot() = FriendsSnapshot(
    friends.map { it.toFriend() }, household.map { it.toFriend().copy(household = true) },
    incoming.map { it.toRequest(true) }, outgoing.map { it.toRequest(false) },
)

fun SocialMeDto.toMe() = SocialMe(pid, handle.toHandle(), myStatusOf(status), avatarColorOf(avatarColor), avatar = avatar)

fun SocialProfileDto.toProfile() = SocialProfile(
    pid = pid, handle = handle.toHandle(), avatarColor = avatarColorOf(avatarColor), bio = bio,
    statusEmoji = customStatus?.emoji, statusText = customStatus?.text, statusExpiresAt = customStatus?.expiresAt, bannerUrl = TmdbImages.large(banner?.backdrop),
    favorites = favorites.map { mediaTitle(it.type, it.tmdbId, it.title, it.poster) }, hoursWatched = stats.hoursWatched?.toInt(),
    notes = stats.notes, friends = stats.friends, friendSince = friendSince, commonTitles = commonTitles, mutualFriends = mutualFriends, avatar = avatar,
)

fun HomeFriendDto.toFriend() = Friend(pid, handle.toHandle(), avatarColorOf(avatarColor), avatar = avatar, nickname = nickname)

fun HomeWatchingItemDto.toWatch() = FriendWatch(
    friend.toFriend(), mediaTitle(media.type, media.tmdbId, media.title, media.poster), updatedAt, media.season, media.episode,
    pos, duration, finished, live,
)

/** Coup de cœur ; null sans mot (la carte du web n'est pas écrite). */
fun HomeRecommendationDto.toReco(): FriendReco? = word.trim().takeIf { it.isNotEmpty() }?.let {
    FriendReco(friend.toFriend(), mediaTitle(media.type, media.tmdbId, media.title, media.poster), it, createdAt)
}

fun HistoryItemDto.toWatch(friend: Friend) = FriendWatch(friend, mediaTitle(type, tmdbId, title, poster), updatedAt, season, episode, pos, duration, watched)

fun CustomStatus.toDto() = CustomStatusDto(emoji.ifEmpty { null }, text.ifEmpty { null }, expiresAt)
