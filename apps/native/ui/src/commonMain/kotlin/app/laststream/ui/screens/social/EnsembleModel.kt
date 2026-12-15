package app.laststream.ui.screens.social

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.Evening
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.friendCounts
import app.laststream.core.model.friendsOrder

/** Une carte de la rangée « Salons et soirées » (ensembleHome.ts `sessionsRowHTML`). */
sealed interface SessionItem {
    val key: String

    /** Salon d'un ami ([public] = salon public d'inconnus). */
    data class Room(val room: PartyRoom, val host: Friend?, val public: Boolean) : SessionItem {
        override val key get() = "room:${room.id}"
    }

    /** Ami qui regarde seul. */
    data class Watch(val friend: Friend) : SessionItem {
        override val key get() = "watch:${friend.pid}"
    }

    /** Soirée planifiée. */
    data class Night(val evening: Evening, val host: Friend?) : SessionItem {
        override val key get() = "evening:${evening.id}"
    }
}

private fun Friend.hosts(room: PartyRoom) = room.host == handle.name || room.host == handle.full || room.host == displayName

/**
 * Cartes de « Salons et soirées », dans l'ordre du web : salons des amis, amis qui regardent seuls (ni hôtes, ni « ne pas
 * déranger »), soirées à venir, salons publics où il reste de la place.
 */
fun sessionItems(snapshot: FriendsSnapshot, rooms: List<PartyRoom>, evenings: List<Evening>): List<SessionItem> {
    val circle = snapshot.circle
    val mine = rooms.filter { r -> circle.any { it.hosts(r) } }
    val hostNames = mine.map { it.host }.toSet()
    val solo = friendsOrder(snapshot).filter {
        it.isWatching && it.status != PresenceStatus.Dnd && it.handle.name !in hostNames && it.handle.full !in hostNames
    }
    val pub = rooms.filter { it !in mine && it.hasRoom }
    return mine.map { r -> SessionItem.Room(r, circle.firstOrNull { it.hosts(r) }, public = false) } +
        solo.map { SessionItem.Watch(it) } +
        evenings.filter { !it.cancelled }.map { e -> SessionItem.Night(e, circle.firstOrNull { it.pid == e.hostPid }) } +
        pub.map { SessionItem.Room(it, null, public = true) }
}

/** « 3 en ligne · 1 regarde » (en-tête de la rangée « Tes amis »), vide sans personne en ligne. */
fun friendsCountLine(friends: List<Friend>, s: SocialStrings): String {
    val c = friendCounts(friends)
    val watching = when {
        c.watching > 1 -> fill(s.watchingN, "n" to c.watching)
        c.watching == 1 -> s.oneWatching
        else -> ""
    }
    return listOf(if (c.online > 0) fill(s.onlineN, "n" to c.online) else "", watching).filter { it.isNotEmpty() }.joinToString(" · ")
}

/** Onglets de la page Ensemble (ensembleTabs.ts), dans l'ordre. */
enum class EnsembleTab { Now, Tonight, Upcoming, Public, Past }

fun ensembleTabLabel(tab: EnsembleTab, s: SocialStrings): String = when (tab) {
    EnsembleTab.Now -> s.tabNow
    EnsembleTab.Tonight -> s.tabTonight
    EnsembleTab.Upcoming -> s.tabUpcoming
    EnsembleTab.Public -> s.tabPublic
    EnsembleTab.Past -> s.tabPast
}
