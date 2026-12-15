package app.laststream.core.model

// Cœur pur du statut personnalisé : règles de socialProfileModel.ts (EMOJIS, EXPIRIES, STATUS_TEXT_MAX, customStatusOf) et
// socialFmt.ts (customStatusText). Sans effet de bord.

/** Texte d'un statut personnalisé : 60 caractères au plus (`STATUS_TEXT_MAX` de socialProfileModel.ts). */
const val STATUS_TEXT_MAX = 60
private const val HOUR_MS = 3_600_000L
private const val STATUS_HOURS = 4
private const val TONIGHT_MIN = 23 * 60 + 59

/** Emojis proposés pour le statut personnalisé (`EMOJIS` de socialProfileModel.ts). */
val STATUS_EMOJIS = listOf(
    "🍿", "🎬", "🎥", "📺", "🛋️", "🌙", "☕", "🎧", "😴", "🤩", "😎", "🥳",
    "🤔", "🔥", "❤️", "👀", "🧠", "👾", "🚀", "🦇", "🧙", "🐉", "🎮", "🌧️",
)

/** Échéance du statut : dans 4 h, ce soir (23 h 59) ou jamais (`EXPIRIES`). */
enum class StatusExpiry { FourHours, Tonight, Never }

/**
 * Instant d'effacement d'un choix (`expiryAt`) : maintenant + 4 h, 23 h 59 locales du jour (ou + 4 h si c'est passé),
 * null pour jamais. [offsetMin] : décalage local en minutes.
 */
fun statusExpiryAt(choice: StatusExpiry, now: Long, offsetMin: Int): Long? = when (choice) {
    StatusExpiry.FourHours -> now + STATUS_HOURS * HOUR_MS
    StatusExpiry.Tonight -> {
        val local = now + offsetMin * 60_000L
        val dayStart = local.floorDiv(86_400_000L) * 86_400_000L - offsetMin * 60_000L
        val at = dayStart + TONIGHT_MIN * 60_000L
        if (at > now) at else now + STATUS_HOURS * HOUR_MS
    }
    StatusExpiry.Never -> null
}

/** Statut à envoyer : emoji et texte nettoyés (texte coupé à [STATUS_TEXT_MAX] caractères) ; null s'ils sont vides tous deux. */
fun customStatusOf(emoji: String, text: String, expiresAt: Long?): CustomStatus? {
    val e = emoji.trim()
    val t = text.trim().takeCodePoints(STATUS_TEXT_MAX).trim()
    return if (e.isEmpty() && t.isEmpty()) null else CustomStatus(e, t, expiresAt)
}

/** Statut encore valable à [now] (non expiré), sinon null (`activeCustomStatus` du serveur). */
fun activeCustomStatus(status: CustomStatus?, now: Long): CustomStatus? =
    status?.takeIf { it.expiresAt == null || it.expiresAt > now }

/** « 🍿 Soirée SF » (`customStatusText`), ou chaîne vide. */
fun customStatusLabel(status: CustomStatus?): String =
    listOf(status?.emoji.orEmpty(), status?.text.orEmpty()).filter { it.isNotEmpty() }.joinToString(" ")

/** Les [n] premiers caractères (points de code, sans couper une paire de substitution). */
private fun String.takeCodePoints(n: Int): String {
    var count = 0
    var i = 0
    while (i < length && count < n) {
        i += if (this[i].isHighSurrogate() && i + 1 < length && this[i + 1].isLowSurrogate()) 2 else 1
        count++
    }
    return substring(0, i)
}
