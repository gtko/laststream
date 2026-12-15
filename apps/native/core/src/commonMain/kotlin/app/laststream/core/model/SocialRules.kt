package app.laststream.core.model

// Cœur pur du social : règles reprises du web (socialV2Api.ts `validateHandle`, ensembleHome.ts `friendsOrder` et
// `activityItems`, friendRail.ts `railGroups`, ensemble.ts `roomHashOfCode`, party/join.ts `joinLinkOf`). Sans effet de bord.

/** Alphabet des tags (sans 0, O, 1, I, L) et longueurs du handle. */
const val TAG_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
const val TAG_LENGTH = 4
const val HANDLE_NAME_MIN = 2
const val HANDLE_NAME_MAX = 20

/** Tuiles d'amis de la rangée « Tes amis » (au-delà : « Tous les amis ») et événements d'activité montrés. */
const val FRIENDS_ROW_MAX = 16
const val ACTIVITY_ROW_MAX = 12

private val HANDLE_NAME = Regex("""^[\p{L}\p{N} _-]+$""")
private val ROOM_ID = Regex("""^[A-Za-z0-9_-]{1,64}$""")
private val ROOM_IN_LINK = Regex("""#/party/(?:join/)?([A-Za-z0-9_-]{1,64})(?:[?/].*)?$""")

/**
 * Lit un handle `Nom#TAG` saisi librement : espaces autour retirés, tag en majuscules. Null si le nom (2 à 20 caractères :
 * lettres, chiffres, espace, `_`, `-`) ou le tag (4 caractères de [TAG_ALPHABET]) est invalide.
 */
fun validateHandle(input: String): Handle? {
    val parts = input.split('#')
    if (parts.size != 2) return null
    val name = parts[0].trim()
    val tag = parts[1].trim().uppercase()
    val length = name.codePointCount()
    if (length !in HANDLE_NAME_MIN..HANDLE_NAME_MAX || !HANDLE_NAME.matches(name)) return null
    if (tag.length != TAG_LENGTH || tag.any { it !in TAG_ALPHABET }) return null
    return Handle(name, tag)
}

private fun String.codePointCount(): Int {
    var n = 0
    var i = 0
    while (i < length) {
        i += if (this[i].isHighSurrogate() && i + 1 < length && this[i + 1].isLowSurrogate()) 2 else 1
        n++
    }
    return n
}

private fun rank(f: Friend): Int = if (f.isWatching) -1 else f.status.ordinal

/** Amis non masqués : qui regarde d'abord, puis en ligne, absent, occupé, hors ligne ; à égalité, par nom (`friendsOrder`). */
fun friendsOrder(snapshot: FriendsSnapshot): List<Friend> =
    snapshot.circle.filter { !it.muted }.sortedWith(compareBy<Friend> { rank(it) }.thenBy { it.displayName.lowercase() })

/** Groupe du rail d'amis. */
enum class RailGroup { Watching, Online, Offline }

/** Amis et foyer répartis en regarde / en ligne / hors ligne, favoris d'abord puis par nom (`railGroups`). */
fun railGroups(snapshot: FriendsSnapshot): Map<RailGroup, List<Friend>> {
    val groups = snapshot.circle.groupBy {
        when {
            it.watching != null -> RailGroup.Watching
            it.status == PresenceStatus.Offline -> RailGroup.Offline
            else -> RailGroup.Online
        }
    }
    return RailGroup.entries.associateWith { g ->
        groups[g].orEmpty().sortedWith(compareByDescending<Friend> { it.favorite }.thenBy { it.displayName.lowercase() })
    }
}

/** Compteur de la rangée « Tes amis » : en ligne, en train de regarder. */
data class FriendCounts(val online: Int, val watching: Int)

fun friendCounts(friends: List<Friend>): FriendCounts =
    FriendCounts(friends.count { it.status != PresenceStatus.Offline }, friends.count { it.isWatching })

/** Événements montrés : les plus récents, un seul par ami et par titre, sans les amis masqués (`activityItems`). */
fun activityItems(items: List<ActivityEntry>, muted: Set<String> = emptySet()): List<ActivityEntry> =
    items.sortedByDescending { it.at }
        .filter { it.pid !in muted }
        .distinctBy { it.pid + ":" + it.title.type + ":" + it.title.id }
        .take(ACTIVITY_ROW_MAX)

/**
 * Salon désigné par la saisie de « Rejoindre avec un code » ou par un QR code scanné : lien d'invitation complet (avec ou
 * sans jeton d'invité), `#/party/<id>` ou identifiant seul. Null si la saisie n'est pas reconnue (`roomHashOfCode`).
 */
fun roomIdOfCode(raw: String): String? {
    val v = raw.trim()
    if (v.isEmpty()) return null
    val at = v.indexOf("#/")
    if (at >= 0) return ROOM_IN_LINK.find(v.substring(at))?.groupValues?.get(1)
    return v.takeIf { ROOM_ID.matches(it) }
}

/** Lien d'un salon pour un compte Laststream (`#/party/<id>`), à partager ou à montrer en QR code. */
fun partyLinkOf(base: String, roomId: String): String = base.trimEnd('/') + "/#/party/" + roomId

/** Lien d'invitation sans compte (`joinLinkOf`) : `<base>/#/party/join/<id>?t=<jeton>`. */
fun guestLinkOf(base: String, roomId: String, token: String): String =
    base.trimEnd('/') + "/#/party/join/" + percentEncode(roomId) + "?t=" + percentEncode(token)

private const val UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"

/** `encodeURIComponent` du web. */
fun percentEncode(s: String): String = buildString {
    for (b in s.encodeToByteArray()) {
        val c = b.toInt().toChar()
        if (b >= 0 && c in UNRESERVED) append(c) else append('%').append(((b.toInt() and 0xFF) + 0x100).toString(16).substring(1).uppercase())
    }
}

/** Conversation directe avec un profil (`dm:<pid>`). */
fun dmConv(pid: String): String = "dm:$pid"

/** Profil de l'autre d'une conversation directe, null pour un groupe. */
fun peerOfConv(conv: String): String? = conv.removePrefix("dm:").takeIf { conv.startsWith("dm:") && it.isNotEmpty() }

/** Soirées d'un onglet de la page Ensemble. */
enum class EveningTab { Tonight, Upcoming, Past }

/**
 * Soirées d'un onglet : « Ce soir » commence entre [dayStart] et [dayEnd] (ms, journée locale), « À venir » après la journée,
 * « Passées » avant [now] ; triées par début (les passées, les plus récentes d'abord). Les annulées restent dans « À venir ».
 */
fun eveningsFor(tab: EveningTab, all: List<Evening>, now: Long, dayStart: Long, dayEnd: Long): List<Evening> = when (tab) {
    EveningTab.Tonight -> all.filter { it.startsAt in dayStart until dayEnd && it.startsAt >= now - TONIGHT_GRACE_MS && !it.cancelled }.sortedBy { it.startsAt }
    EveningTab.Upcoming -> all.filter { it.startsAt >= dayEnd }.sortedBy { it.startsAt }
    EveningTab.Past -> all.filter { it.startsAt < now - TONIGHT_GRACE_MS }.sortedByDescending { it.startsAt }
}

/** Une soirée commencée reste « ce soir » deux heures (fenêtre d'ouverture du salon, T+2 h). */
const val TONIGHT_GRACE_MS = 2 * 3_600_000L

/** Message d'une saisie de chat ou de conversation : sans espaces autour, null si vide ; borné à [max] caractères. */
fun cleanMessage(raw: String, max: Int = 2000): String? = raw.trim().take(max).takeIf { it.isNotEmpty() }
