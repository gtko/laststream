package app.laststream.core.sources

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive

/** Ce que la liste unique impose à chaque côté (unifiedOrder.ts `SplitOrder`). */
data class SplitOrder(
    /** Identifiants des serveurs, dans l'ordre de la liste. */
    val media: List<String>,
    /** Clés des extensions, dans l'ordre de la liste. */
    val addons: List<String>,
    /** Serveurs rangés sous au moins une extension : leurs fichiers passent après ceux des extensions. */
    val after: List<String>,
)

/**
 * Ordre unique des sources (apps/web/src/sources/unifiedOrder.ts) : la médiathèque (sur l'appareil) et les extensions
 * (configuration du compte) dans une seule liste. Chaque côté garde sa vérité : cette liste dit seulement où chaque
 * élément s'intercale. Clés : `m:<id du serveur>` ou `a:<clé de l'extension>`. Fonctions pures.
 */
object UnifiedOrder {
    fun mediaKey(id: String): String = "m:$id"
    fun addonKey(key: String): String = "a:$key"
    fun isMediaKey(k: String): Boolean = k.startsWith("m:")
    fun keyId(k: String): String = k.drop(2)

    /**
     * Liste unique d'après l'ordre enregistré et les deux listes à jour. Les éléments disparus sont oubliés ; un nouveau
     * serveur se place juste après le dernier serveur (en tête s'il n'y en a pas), une nouvelle extension tout en bas.
     */
    fun merge(saved: List<String>, media: List<String>, addons: List<String>): List<String> {
        val live = (media.map(::mediaKey) + addons.map(::addonKey)).toSet()
        val seen = LinkedHashSet<String>()
        for (k in saved) if (k in live) seen += k
        val slots = seen.toMutableList()
        val lastMedia = slots.indexOfLast(::isMediaKey)
        slots.addAll(lastMedia + 1, media.map(::mediaKey).filter { it !in seen })
        slots.addAll(addons.map(::addonKey).filter { it !in seen })
        // Chaque côté remplit ses places dans son propre ordre.
        val m = ArrayDeque(media.map(::mediaKey))
        val a = ArrayDeque(addons.map(::addonKey))
        return slots.map { if (isMediaKey(it)) m.removeFirst() else a.removeFirst() }
    }

    /** Déplace [key] à l'index [to] (borné). Renvoie une copie identique si rien ne change. */
    fun move(order: List<String>, key: String, to: Int): List<String> {
        val from = order.indexOf(key)
        if (order.isEmpty() || from < 0) return order.toList()
        val dest = to.coerceIn(0, order.size - 1)
        if (from == dest) return order.toList()
        return order.filter { it != key }.toMutableList().apply { add(dest, key) }
    }

    fun split(order: List<String>): SplitOrder {
        val media = mutableListOf<String>()
        val addons = mutableListOf<String>()
        val after = mutableListOf<String>()
        for (k in order) {
            if (!isMediaKey(k)) {
                addons += keyId(k)
                continue
            }
            media += keyId(k)
            if (addons.isNotEmpty()) after += keyId(k)
        }
        return SplitOrder(media, addons, after)
    }

    /** Relit un ordre enregistré (JSON) : liste de clés `m:`/`a:` non vides, sinon vide. */
    fun parse(raw: String?): List<String> {
        val el = runCatching { Json.parseToJsonElement(raw ?: "[]") }.getOrNull() as? JsonArray ?: return emptyList()
        return el.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }.filter { VALID.matches(it) }
    }

    fun encode(order: List<String>): String = JsonArray(order.map(::JsonPrimitive)).toString()

    private val VALID = Regex("^[ma]:.+", RegexOption.DOT_MATCHES_ALL)
}
