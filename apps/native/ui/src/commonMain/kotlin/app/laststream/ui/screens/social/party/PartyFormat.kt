package app.laststream.ui.screens.social.party

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.MediaType
import app.laststream.core.model.PartyEnd
import app.laststream.core.model.PartyLink
import app.laststream.core.model.PartyNotice
import app.laststream.core.model.PartyNoticeKind
import app.laststream.core.model.PartyParticipant
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PrepStatus
import app.laststream.core.model.TitleSummary
import app.laststream.ui.screens.social.clockOf
import kotlin.math.abs
import kotlin.math.roundToInt

/** Écart d'un saut : « 10 s », ou « 1:30 » au-delà d'une minute. */
fun deltaLabel(sec: Double): String {
    val a = abs(sec)
    return if (a < 60) "${a.roundToInt()} s" else clockOf(a)
}

/** Phrase d'un événement du salon (lobbyModel.ts `eventText`). */
fun noticeText(n: PartyNotice, s: SocialStrings): String = when (n.kind) {
    PartyNoticeKind.Pause -> fill(s.evPause, "by" to n.by, "pos" to clockOf(n.pos))
    PartyNoticeKind.Play -> fill(s.evPlay, "by" to n.by)
    PartyNoticeKind.Seek -> {
        val d = n.delta
        when {
            d != null && d < 0 -> fill(s.evBack, "by" to n.by, "d" to deltaLabel(d))
            d != null && d > 0 -> fill(s.evForward, "by" to n.by, "d" to deltaLabel(d))
            else -> fill(s.evSeek, "by" to n.by, "pos" to clockOf(n.pos))
        }
    }
    PartyNoticeKind.Join -> fill(s.evJoin, "by" to n.by)
    PartyNoticeKind.Leave -> fill(s.evLeave, "by" to n.by)
}

/** Message de fin de séance (partyerrors.ts). */
fun endText(end: PartyEnd, s: SocialStrings): String = when (end) {
    PartyEnd.Ended, PartyEnd.Expired -> s.roomClosed
    PartyEnd.Kicked, PartyEnd.Banned -> s.kicked
    PartyEnd.Full -> s.roomIsFull
    PartyEnd.Closed -> s.youLeft
    PartyEnd.Replaced, PartyEnd.NameTaken, PartyEnd.NameChanged, PartyEnd.Failed -> s.cannotJoin
}

/** Ligne d'état de la connexion, vide quand tout va bien. */
fun linkText(link: PartyLink, s: SocialStrings): String = when (link) {
    PartyLink.Idle, PartyLink.Connecting, PartyLink.Reconnecting -> s.connecting
    PartyLink.Closed -> s.disconnected
    PartyLink.Open -> ""
}

/** Préparation d'un participant : Prêt, Cherche une source…, Tampon en cours… */
fun prepText(p: PartyParticipant, s: SocialStrings): String = when {
    p.ready || p.status == PrepStatus.Ready -> s.ready
    p.status == PrepStatus.Buffering -> s.buffering
    else -> s.searchingSource
}

/** Secondes restantes avant le départ (arrondi au-dessus), null sans compte à rebours ou une fois passé. */
fun countdownLeft(countdownAt: Long?, serverNow: Long): Int? {
    val at = countdownAt ?: return null
    val left = at - serverNow
    return if (left <= 0) null else ((left + 999) / 1000).toInt()
}

/** « 2 prêts sur 3 », ou « Tout le monde est prêt ». */
fun readyLine(participants: List<PartyParticipant>, s: SocialStrings): String {
    val ready = participants.count { it.ready || it.status == PrepStatus.Ready }
    return if (participants.isNotEmpty() && ready == participants.size) s.everyoneReady
    else fill(s.readyOf, "ready" to ready, "total" to participants.size)
}

/** Lecture locale d'un salon : le titre du salon (identité TMDB), son épisode, à la position donnée. Null sans identifiant. */
fun playRequestOf(room: PartyRoom, startSec: Double): PlayRequest? {
    val id = room.media.tmdbId ?: return null
    val title = TitleSummary(id, room.media.type, room.title, posterUrl = room.posterUrl)
    val series = room.media.type == MediaType.Series
    return PlayRequest(title, if (series) room.media.season else null, if (series) room.media.episode else null, startSec)
}

/** Nom d'un participant avec « (Moi) », « · hôte », « · invité ». */
fun participantLabel(p: PartyParticipant, me: Boolean, s: SocialStrings): String {
    val name = if (me) "${p.name} (${s.me})" else p.name
    val tags = listOfNotNull(if (p.host) s.hostTag else null, if (p.guest) s.guestTag else null)
    return (listOf(name) + tags).joinToString(" ")
}
