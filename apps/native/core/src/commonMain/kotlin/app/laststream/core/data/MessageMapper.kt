package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.model.*

// Messages, notes, activité et soirées : formes JSON (core.api) → domaine (core.model). Fonctions pures.

private fun kindOf(k: String): MessageKind = when (k) {
    "title" -> MessageKind.Title
    "moment" -> MessageKind.Moment
    "party" -> MessageKind.Party
    "poll" -> MessageKind.Poll
    else -> MessageKind.Text
}

fun MessageDto.toMessage(me: String?) = ChatMessage(
    id = id, conv = conv, fromPid = from, mine = from == me, kind = kindOf(kind), body = body, createdAt = createdAt,
    title = title?.let { mediaTitle(it.type, it.tmdbId, it.title, it.poster).copy(year = it.year) },
    partyId = party?.partyId, partyTitle = party?.title,
)

fun ConversationDto.toConversation(me: String?, base: String = ""): Conversation {
    val g = group
    return if (g != null) {
        val lead = g.members.firstOrNull()
        Conversation(conv, g.name, avatarColorOf(lead?.avatarColor), unread, group = true, last = last?.toMessage(me), avatar = resolveAvatar(lead?.avatar, base))
    } else {
        Conversation(conv, handle?.name ?: pid.orEmpty(), avatarColorOf(avatarColor), unread, peerPid = pid, last = last?.toMessage(me), avatar = resolveAvatar(avatar, base))
    }
}

fun FriendNoteDto.toNote() = FriendNote(
    id = id, authorName = author.handle.name, authorColor = avatarColorOf(author.avatarColor), positionSec = pos,
    emoji = kind == "emoji", body = body, createdAt = createdAt,
    title = media?.let { TitleSummary(it.tmdbId.toString(), mediaTypeOf(it.type), "") }, season = media?.season, episode = media?.episode,
    hidden = hidden == true, authorPid = author.pid,
)

private fun activityKindOf(k: String): ActivityKind? = ActivityKind.entries.firstOrNull { it.name.lowercase() == k }

fun ActivityItemDto.toActivity(base: String = ""): ActivityEntry? {
    val k = activityKindOf(kind) ?: return null
    return ActivityEntry(
        id, pid, handle.name, avatarColorOf(avatarColor), k, mediaTitle(media.type, media.tmdbId, media.title, media.poster), at,
        media.season, media.episode, rating, avatar = resolveAvatar(avatar, base),
    )
}

fun responseOf(s: String?): EveningResponse = when (s) {
    "yes" -> EveningResponse.Yes
    "maybe" -> EveningResponse.Maybe
    "no" -> EveningResponse.No
    else -> EveningResponse.Pending
}

fun EveningDto.toEvening(base: String = "") = Evening(
    id = id, title = title, startsAt = startsAt, tz = tz, hostPid = host.pid, hostName = host.nickname ?: host.handle.name,
    hostColor = avatarColorOf(host.avatarColor), isHost = isHost, myResponse = myResponse?.let(::responseOf),
    guests = guests.map {
        EveningGuest(it.profile.pid, it.profile.nickname ?: it.profile.handle.name, avatarColorOf(it.profile.avatarColor), responseOf(it.response), avatar = resolveAvatar(it.profile.avatar, base))
    },
    cancelled = status == "cancelled", weeklyInterval = recurrence?.interval, partyId = party?.partyId, hostAvatar = resolveAvatar(host.avatar, base),
)

fun NewEvening.toDto() = CreateEveningDto(title, startsAt, tz, guests, weeklyInterval?.let { EveningRecurrenceDto("weekly", it) })

fun EveningResponse.wire(): String = name.lowercase()
