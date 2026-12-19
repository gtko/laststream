package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.model.*
import app.laststream.core.tmdb.TmdbImages

// Salons de visionnage : formes JSON et trames WebSocket (core.api) → domaine (core.model). Fonctions pures.

fun PartyMediaDto.toMedia() = PartyMedia(mediaTypeOf(type), tmdbId?.toString(), imdbId, season, episode)

fun RoomInfoDto.toRoom() = PartyRoom(
    id = id, title = title, host = host, media = media.toMedia(),
    visibility = if (visibility == "public") PartyVisibility.Public else PartyVisibility.Private,
    posterUrl = TmdbImages.medium(poster), language = language, participants = participants, maxParticipants = maxParticipants,
    createdAt = createdAt,
)

fun PartyListItemDto.toRoom() = PartyRoom(
    id = id, title = title, host = host, media = PartyMedia(mediaTypeOf(mediaType)), visibility = PartyVisibility.Public,
    posterUrl = TmdbImages.medium(poster), language = language, participants = participants, maxParticipants = maxParticipants,
)

fun prepOf(s: String?): PrepStatus = when (s) {
    "ready" -> PrepStatus.Ready
    "buffering" -> PrepStatus.Buffering
    else -> PrepStatus.Searching
}

fun ParticipantDto.toParticipant() = PartyParticipant(
    username, avatarColorOf(avatarColor), host, muted, guest == true, ready, quality, prepOf(status), joinedAt, avatar,
)

fun ChatLineDto.toLine() = PartyChatLine(id, from, text, at, pos)

fun PlaybackStateDto.toPlayback() = PartyPlayback(playing, pos, at, rev)

fun PartySettingsDto.toSettings() = PartySettings(
    control = if (control == "host") PartyControl.Host else PartyControl.All,
    waitLate = when (waitLate) {
        "off" -> PartyWaitLate.Off
        "10s" -> PartyWaitLate.TenSeconds
        else -> PartyWaitLate.Always
    },
    reactions = when (reactions) {
        "discreet" -> PartyReactionMode.Discreet
        "off" -> PartyReactionMode.Off
        else -> PartyReactionMode.Float
    },
)

private fun noticeKindOf(k: String?): PartyNoticeKind? = PartyNoticeKind.entries.firstOrNull { it.name.lowercase() == k }

private fun endOf(reason: String?): PartyEnd = PartyEnd.entries.firstOrNull { it.name.lowercase() == reason } ?: PartyEnd.Ended

/**
 * Trame serveur → événement de domaine ; null pour une trame inconnue, incomplète ou sans effet sur l'état (`pong`, vote,
 * signalements…). Le `pong` est traité à part par la séance (horloge).
 */
fun ServerFrameDto.toEvent(): PartyEvent? = playbackEvent() ?: peopleEvent()

/** Trames de la séance : accueil, lecture, titre, réglages, compte à rebours, attente, erreurs, fin. */
private fun ServerFrameDto.playbackEvent(): PartyEvent? = when (t) {
    "welcome" -> welcomeEvent()
    "state" -> state?.let { PartyEvent.State(it.toPlayback(), by.orEmpty()) }
    "media" -> media?.let { m -> state?.let { PartyEvent.Media(m.toMedia(), it.toPlayback()) } }
    "settings" -> settings?.let { PartyEvent.Settings(it.toSettings()) }
    "countdown" -> PartyEvent.Countdown(at)
    "wait" -> PartyEvent.Wait(who.orEmpty())
    "error" -> code?.let { PartyEvent.Error(it) }
    "ended" -> PartyEvent.Ended(endOf(reason))
    else -> null
}

/** Trames des participants : arrivées, départs, discussion, réactions, préparation, modération. */
private fun ServerFrameDto.peopleEvent(): PartyEvent? = when (t) {
    "join" -> participant?.let { PartyEvent.Join(it.toParticipant()) }
    "leave" -> user?.let { PartyEvent.Leave(it) }
    "chat" -> line?.let { PartyEvent.Chat(it.toLine()) }
    "react" -> emoji?.let { PartyEvent.React(PartyReaction(by ?: user.orEmpty(), it, at ?: 0)) }
    "prep" -> user?.let { PartyEvent.Prep(it, ready == true, quality, prepOf(status)) }
    "event" -> noticeKindOf(kind)?.let { PartyEvent.Notice(PartyNotice(it, by.orEmpty(), pos ?: 0.0, delta)) }
    "muted" -> user?.let { PartyEvent.Muted(it, muted == true) }
    "host" -> user?.let { PartyEvent.Host(it) }
    "removed" -> messageId?.let { PartyEvent.Removed(it) }
    else -> null
}

private fun ServerFrameDto.welcomeEvent(): PartyEvent? {
    val y = you ?: return null
    val r = room ?: return null
    return PartyEvent.Welcome(
        me = y.username, room = r.toRoom(), playback = (state ?: PlaybackStateDto()).toPlayback(),
        participants = participants.orEmpty().map { it.toParticipant() }, chat = chat.orEmpty().map { it.toLine() },
        settings = (settings ?: PartySettingsDto()).toSettings(), countdownAt = countdownAt,
    )
}

/** Corps de création d'un salon : les champs inconnus sont omis. */
fun NewParty.toDto(profileId: String) = CreatePartyDto(
    profileId = profileId,
    visibility = if (visibility == PartyVisibility.Public) "public" else "private",
    title = title.title,
    poster = TmdbImages.pathOf(title.posterUrl),
    language = language,
    media = CreatePartyMediaDto(
        type = mediaKindOf(title.type), tmdbId = title.id.toLongOrNull(), imdbId = title.imdbId,
        season = season.takeIf { title.type == MediaType.Series }, episode = episode.takeIf { title.type == MediaType.Series },
    ),
)
