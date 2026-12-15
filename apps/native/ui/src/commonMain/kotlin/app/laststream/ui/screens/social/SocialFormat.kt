package app.laststream.ui.screens.social

import androidx.compose.ui.graphics.Color
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ActivityKind
import app.laststream.core.model.Evening
import app.laststream.core.model.Friend
import app.laststream.core.model.MyStatus
import app.laststream.core.model.PresenceStatus

private const val MIN_MS = 60_000L
private const val HOUR_MS = 3_600_000L
private const val DAY_MS = 86_400_000L

/** Fenêtre d'ouverture du salon par l'hôte : de T-15 min à T+2 h (eveningCard.ts, miroir du serveur). */
private const val OPEN_BEFORE_MS = 15 * MIN_MS
private const val OPEN_AFTER_MS = 2 * HOUR_MS

/** Couleur d'avatar « #RRGGBB » du serveur (filtrée : toute autre valeur donne la couleur de repli). */
fun hexColor(hex: String?, fallback: Long = 0xFF2F6F73): Color {
    val v = hex?.removePrefix("#")?.takeIf { it.length == 6 }?.toLongOrNull(16) ?: return Color(fallback)
    return Color(0xFF000000 or v)
}

private fun pad2(n: Int) = n.toString().padStart(2, '0')

/** Position en secondes : « 34:12 », ou « 1:02:03 » à partir d'une heure (socialFmt.ts `clock`). */
fun clockOf(sec: Double): String {
    val s = maxOf(0L, sec.toLong())
    val h = s / 3600
    val m = ((s % 3600) / 60).toInt()
    val r = (s % 60).toInt()
    return if (h > 0) "$h:${pad2(m)}:${pad2(r)}" else "$m:${pad2(r)}"
}

/** « S01E03 » avec saison et épisode, vide sinon (socialFmt.ts `episodeCode`). */
fun episodeCode(season: Int?, episode: Int?): String =
    if (season != null && episode != null) "S${pad2(season)}E${pad2(episode)}" else ""

/** Libellé d'une présence (`SEEN_LABEL`). */
fun presenceLabel(status: PresenceStatus, s: SocialStrings): String = when (status) {
    PresenceStatus.Online -> s.statusOnline
    PresenceStatus.Away -> s.statusAway
    PresenceStatus.Dnd -> s.statusDnd
    PresenceStatus.Offline -> s.statusOffline
}

/** Libellé de mon statut (`STATUS_OPTIONS`). */
fun myStatusLabel(status: MyStatus, s: SocialStrings): String = when (status) {
    MyStatus.Online -> s.statusOnline
    MyStatus.Away -> s.statusAway
    MyStatus.Dnd -> s.statusDnd
    MyStatus.Invisible -> s.statusInvisible
}

/**
 * Sous-titre d'un ami (friendRail.ts) : ce qu'il regarde (« Dune · S01E03 · en pause »), sinon son statut personnalisé,
 * sinon sa présence.
 */
fun friendLine(f: Friend, s: SocialStrings): String {
    val w = f.watching
    if (w != null && f.status != PresenceStatus.Offline) {
        return listOf(w.title.title, episodeCode(w.season, w.episode), if (w.paused) s.pausedTag else "").filter { it.isNotEmpty() }.joinToString(" · ")
    }
    val custom = listOfNotNull(f.statusEmoji, f.statusText).joinToString(" ").trim()
    return custom.ifEmpty { presenceLabel(f.status, s) }
}

/** Ancienneté : « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j ». */
fun agoLabel(at: Long, now: Long, s: SocialStrings): String {
    val d = maxOf(0L, now - at)
    return when {
        d < MIN_MS -> s.justNow
        d < HOUR_MS -> fill(s.agoMin, "n" to d / MIN_MS)
        d < DAY_MS -> fill(s.agoHour, "n" to d / HOUR_MS)
        else -> fill(s.agoDay, "n" to d / DAY_MS)
    }
}

/** Jour local (nombre de jours depuis le 1er janvier 1970) d'un instant, pour un décalage de fuseau en minutes. */
fun localDay(ts: Long, offsetMin: Int): Long = (ts + offsetMin * MIN_MS).floorDiv(DAY_MS)

/** Bornes [début, fin) du jour local de [now] (onglet « Ce soir »). */
fun localDayBounds(now: Long, offsetMin: Int): Pair<Long, Long> {
    val start = localDay(now, offsetMin) * DAY_MS - offsetMin * MIN_MS
    return start to start + DAY_MS
}

/** Jour de la semaine local, lundi = 0. Le 1er janvier 1970 était un jeudi. */
fun weekdayOf(ts: Long, offsetMin: Int): Int = (localDay(ts, offsetMin) + 3).mod(7L).toInt()

/** (mois 1..12, jour 1..31) d'un jour depuis 1970 (algorithme civil de H. Hinnant). */
fun monthDayOf(day: Long): Pair<Int, Int> {
    val z = day + 719_468
    val era = z.floorDiv(146_097L)
    val doe = z - era * 146_097
    val yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
    val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    val mp = (5 * doy + 2) / 153
    val d = (doy - (153 * mp + 2) / 5 + 1).toInt()
    val m = (if (mp < 10) mp + 3 else mp - 9).toInt()
    return m to d
}

/** « Ce soir », « Demain », puis « ven. 30 oct. » ; le jour d'une soirée passée n'est jamais « Ce soir » (eveningCard.ts). */
fun dayLabel(ts: Long, now: Long, offsetMin: Int, s: SocialStrings): String {
    val day = localDay(ts, offsetMin)
    val today = localDay(now, offsetMin)
    if (day == today && ts >= now - 2 * HOUR_MS) return s.tabTonight
    if (day == today + 1) return s.tomorrow
    val (m, d) = monthDayOf(day)
    val wd = s.weekdaysShort[weekdayOf(ts, offsetMin)]
    return if (s.isEnglish) "$wd, ${s.monthsShort[m - 1]} $d" else "$wd $d ${s.monthsShort[m - 1]}"
}

/** Heure locale « 21:00 » (fr) ou « 9:00 PM » (en). */
fun timeLabel(ts: Long, offsetMin: Int, english: Boolean): String {
    val minutes = (ts + offsetMin * MIN_MS).floorDiv(MIN_MS).mod(24 * 60L).toInt()
    val h = minutes / 60
    val m = minutes % 60
    if (!english) return "${pad2(h)}:${pad2(m)}"
    val h12 = if (h % 12 == 0) 12 else h % 12
    return "$h12:${pad2(m)} " + if (h < 12) "AM" else "PM"
}

/** « Chaque dimanche », « Un dimanche sur deux », vide pour une soirée ponctuelle. */
fun recurrenceLabel(weeklyInterval: Int?, startsAt: Long, offsetMin: Int, s: SocialStrings): String {
    val day = s.weekdaysLong[weekdayOf(startsAt, offsetMin)]
    return when (weeklyInterval) {
        null -> ""
        2 -> fill(s.everyOtherDay, "day" to day)
        else -> fill(s.everyDay, "day" to day)
    }
}

/** « Tu organises cette soirée » / « Proposée par Camille », avec « · 2 sur 3 confirmés ». */
fun eveningSummary(e: Evening, s: SocialStrings): String {
    val sub = if (e.isHost) s.youHost else fill(s.proposedBy, "host" to e.hostName)
    if (e.guests.isEmpty()) return sub
    return sub + " " + fill(s.guestsConfirmed, "yes" to e.going, "length" to e.guests.size)
}

/** L'hôte peut ouvrir le salon : soirée maintenue, sans salon, entre T-15 min et T+2 h. */
fun canOpenRoom(e: Evening, now: Long): Boolean =
    e.isHost && !e.cancelled && e.partyId == null && now >= e.startsAt - OPEN_BEFORE_MS && now <= e.startsAt + OPEN_AFTER_MS

/** Un invité peut répondre tant que la soirée est maintenue et n'a pas commencé. */
fun canAnswer(e: Evening, now: Long): Boolean = !e.isHost && !e.cancelled && now < e.startsAt

/** Pastille d'une entrée d'activité (ensembleHome.ts `BADGE`). */
fun activityBadge(kind: ActivityKind, s: SocialStrings): String = when (kind) {
    ActivityKind.Started -> s.badgeStarted
    ActivityKind.Finished -> s.badgeFinished
    ActivityKind.Rated, ActivityKind.Noted -> s.badgeNoted
    ActivityKind.Favorited -> s.badgeFavorited
    ActivityKind.Listed -> s.badgeListed
}

/** Message lisible d'un code d'erreur de l'API sociale (socialFmt.ts `ADD_ERRORS`). */
fun socialErrorText(code: String?, s: SocialStrings): String = when (code) {
    "invalid_handle" -> s.errInvalidHandle
    "handle_not_found" -> s.errHandleNotFound
    "already_friends" -> s.errAlreadyFriends
    "already_requested" -> s.errAlreadyRequested
    "self" -> s.errSelf
    "friend_limit_reached" -> s.errFriendLimit
    else -> s.errGeneric
}
