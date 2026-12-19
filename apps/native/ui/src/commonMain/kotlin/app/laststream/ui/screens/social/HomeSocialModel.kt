package app.laststream.ui.screens.social

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.Evening
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.PresenceStatus
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import app.laststream.core.model.FriendReco
import kotlin.math.roundToInt

/** Cartes « regarde » au plus dans « Avec tes amis, maintenant » (homeSocialNow.ts `NOW_MAX`). */
internal const val NOW_MAX = 8

/** Visages de la carte « en ligne » (`ONLINE_FACES`). */
internal const val ONLINE_FACES = 3

/** Affiches au plus dans « Ce que regardent tes amis » (homeSocialRows.ts `WATCH_MAX`). */
internal const val WATCH_MAX = 12

/** Coups de cœur au plus (`RECO_MAX`). */
internal const val RECO_MAX = 12

/** Modèle de « Avec tes amis, maintenant » : amis qui regardent, amis en ligne sans lecture (`nowModel`). */
internal data class NowModel(val watching: List<Friend>, val online: List<Friend>) {
    val isEmpty: Boolean get() = watching.isEmpty() && online.isEmpty()
}

/** Proches non masqués : ceux qui regardent (8 au plus) et ceux qui sont en ligne sans rien regarder. */
internal fun nowModel(circle: List<Friend>): NowModel {
    val shown = circle.filter { !it.muted }
    return NowModel(
        watching = shown.filter { it.isWatching }.take(NOW_MAX),
        online = shown.filter { it.watching == null && it.status != PresenceStatus.Offline },
    )
}

/** « 2 regardent · 3 en ligne » à côté du titre de la rangée. */
internal fun nowCountLine(m: NowModel, s: SocialStrings): String = listOfNotNull(
    when (m.watching.size) {
        0 -> null
        1 -> s.oneWatching
        else -> fill(s.watchingN, "n" to m.watching.size)
    },
    m.online.size.takeIf { it > 0 }?.let { fill(s.onlineN, "n" to it) },
).joinToString(" · ")

/** « Inès, Sam et Malo » ; au-delà de trois : « Inès, Sam et 4 autres » (`namesList`). */
internal fun namesList(friends: List<Friend>, s: SocialStrings): String {
    val names = friends.map { it.displayName }
    return when {
        names.size <= 1 -> names.firstOrNull().orEmpty()
        names.size <= ONLINE_FACES -> fill(s.namesTwo, "a" to names.dropLast(1).joinToString(", "), "b" to names.last())
        else -> fill(s.namesMore, "a" to names.take(2).joinToString(", "), "n" to names.size - 2)
    }
}

/** Phrase de la carte « en ligne » : « Inès est en ligne » / « Inès et Sam sont en ligne ». */
internal fun onlineLine(online: List<Friend>, s: SocialStrings): String =
    fill(if (online.size > 1) s.areOnline else s.isOnline, "who" to namesList(online, s))

/** Avancement en pourcentage entier (0 à 100) d'une lecture, 0 sans durée connue (`progressPct`). */
internal fun progressPct(positionSec: Double?, durationSec: Double?): Int {
    val d = durationSec ?: return 0
    if (d <= 0.0) return 0
    return ((positionSec ?: 0.0) / d * 100).roundToInt().coerceIn(0, 100)
}

/** « Sintel · S1·E2 » sous le nom d'un ami qui regarde. */
internal fun watchingSub(w: FriendWatching): String =
    listOf(w.title.title, episodeCode(w.season, w.episode)).filter { it.isNotEmpty() }.joinToString(" · ")

/** Code d'épisode des affiches de l'accueil (homeSocialRows.ts `epCode`) : « S1·E2 », vide pour un film. */
internal fun posterEpCode(season: Int?, episode: Int?): String = if (season != null && episode != null) "S$season·E$episode" else ""

/** Avancement d'une affiche de « Ce que regardent tes amis » : 100 si terminé. */
internal fun watchPct(w: FriendWatch): Int = if (w.finished) 100 else progressPct(w.positionSec, w.durationSec)

/** Ligne sous l'affiche : « S1·E2 · 40 % », « Terminé ». */
internal fun watchMeta(w: FriendWatch, s: SocialStrings): String {
    val pct = watchPct(w)
    val state = when {
        w.finished -> s.finished
        pct > 0 -> "$pct %"
        else -> ""
    }
    return listOf(posterEpCode(w.season, w.episode), state).filter { it.isNotEmpty() }.joinToString(" · ")
}

/** Libellé accessible : « Camille : Sintel, S1·E2, en cours ». */
internal fun watchLabel(w: FriendWatch, s: SocialStrings): String {
    val ep = posterEpCode(w.season, w.episode)
    return w.friend.displayName + " : " + w.title.title + (if (ep.isNotEmpty()) ", $ep" else "") + (if (w.live) s.inProgressA11y else "")
}

/**
 * Affiches de « Ce que regardent tes amis » : sans les lectures en cours quand « Avec tes amis, maintenant » est posée
 * ([skipLive]), 12 au plus.
 */
internal fun watchingItems(items: List<FriendWatch>, skipLive: Boolean): List<FriendWatch> =
    items.filter { !(skipLive && it.live) && it.title.title.isNotEmpty() }.take(WATCH_MAX)

/** Citation sous un coup de cœur : le nom en gras ([strong]), puis « — « mot » ». */
internal fun recoQuote(r: FriendReco, strong: Color): AnnotatedString = buildAnnotatedString {
    withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = strong)) { append(r.friend.displayName) }
    append(" — « " + r.word + " »")
}

/** Soirées à venir (pas encore commencées, non annulées), la plus proche d'abord (`upcomingEvenings`). */
internal fun upcomingEvenings(evenings: List<Evening>, now: Long): List<Evening> =
    evenings.filter { it.startsAt >= now && !it.cancelled }.sortedBy { it.startsAt }

/** « Proposée par Camille. 2 confirmés. » sous le titre d'une soirée. */
internal fun eveningSub(e: Evening, s: SocialStrings): String {
    val going = e.going
    return listOfNotNull(
        e.hostName.takeIf { it.isNotBlank() }?.let { fill(s.proposedByDot, "host" to it) },
        going.takeIf { it > 0 }?.let { fill(s.confirmedN, "length" to it, "v" to if (it > 1) "s" else "") },
    ).joinToString(" ")
}
