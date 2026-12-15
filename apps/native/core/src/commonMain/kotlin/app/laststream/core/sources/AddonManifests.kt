package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.obj
import app.laststream.core.api.str
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.CatalogDisplay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Adresses et manifests des extensions Stremio (settings-sources.ts `normalizeManifestUrl`, `configureUrl`,
 * `manifestInfo` ; data/addonCatalog.ts `parseManifestCatalogs`, `catalogUrl`, `catalogDisplay`). Fonctions pures.
 */
object AddonManifests {
    private val SCHEME = Regex("^https?://", RegexOption.IGNORE_CASE)
    private val HOST = Regex("^https?://[^/\\s?#]+", RegexOption.IGNORE_CASE)

    /** `stremio://…` → `https://…` (espaces retirés, les autres adresses inchangées). */
    fun toHttpsUrl(raw: String?): String = raw.orEmpty().trim().replace(Regex("^stremio://", RegexOption.IGNORE_CASE), "https://")

    /** Adresse du manifest (`…/manifest.json`) d'une saisie avec ou sans schéma et suffixe ; vide si invalide. */
    fun normalizeManifestUrl(raw: String?): String {
        var u = toHttpsUrl(raw)
        if (u.isEmpty()) return ""
        if (!SCHEME.containsMatchIn(u)) u = "https://$u"
        val host = HOST.find(u)?.value ?: return ""
        if (u.any { it.isWhitespace() }) return ""
        val rest = u.substring(host.length)
        val cut = rest.indexOfFirst { it == '?' || it == '#' }.let { if (it < 0) rest.length else it }
        var path = rest.substring(0, cut)
        val tail = rest.substring(cut)
        if (!path.endsWith("/manifest.json", ignoreCase = true)) path = path.trimEnd('/') + "/manifest.json"
        return host + path + tail
    }

    /** Page de configuration : `/manifest.json` devient `/configure` (préfixe et paramètres gardés) ; vide si invalide. */
    fun configureUrl(raw: String?): String {
        val m = normalizeManifestUrl(raw)
        return if (m.isEmpty()) "" else m.replace(Regex("/manifest\\.json", RegexOption.IGNORE_CASE), "/configure")
    }

    /** Base de l'extension : l'adresse du manifest sans `/manifest.json` ni paramètres. Vide si invalide. */
    fun baseOf(raw: String?): String {
        val m = normalizeManifestUrl(raw)
        if (m.isEmpty()) return ""
        val noQuery = m.substringBefore('?').substringBefore('#')
        return noQuery.replace(Regex("/manifest\\.json$", RegexOption.IGNORE_CASE), "").trimEnd('/')
    }

    /** Route `catalog` d'une extension : `{base}/catalog/{type}/{id}.json` (avec `skip=` à partir de la page 2). */
    fun catalogUrl(base: String, type: String, id: String, skip: Int = 0): String {
        val path = "$base/catalog/${enc(type)}/${enc(id)}"
        return if (skip > 0) "$path/skip=$skip.json" else "$path.json"
    }

    /** Lit un manifest : nom, version, description, logo, types, ressource `stream`, configuration, catalogues. */
    fun parse(m: JsonObject): AddonManifest {
        val resources = (m["resources"] as? JsonArray).orEmpty()
        val names = resources.mapNotNull { r -> (r as? JsonPrimitive)?.content ?: (r as? JsonObject)?.str("name") }
        val prefixes = strings(m["idPrefixes"]) + resources.flatMap { (it as? JsonObject)?.let { o -> strings(o["idPrefixes"]) }.orEmpty() }
        val hints = m.obj("behaviorHints")
        return AddonManifest(
            name = m.str("name").orEmpty(),
            version = m.str("version").orEmpty(),
            description = m.str("description").orEmpty(),
            logo = (m.str("logo") ?: m.str("icon")).orEmpty().takeIf { SCHEME.containsMatchIn(it) }.orEmpty(),
            types = strings(m["types"]).distinct(),
            hasStream = "stream" in names,
            configurable = hints?.bool("configurable") == true || hints?.bool("configurationRequired") == true,
            catalogs = catalogs(m["catalogs"]),
            idPrefixes = prefixes.distinct(),
        )
    }

    private fun catalogs(raw: JsonElement?): List<AddonCatalog> = (raw as? JsonArray).orEmpty().mapNotNull { c ->
        val o = c as? JsonObject ?: return@mapNotNull null
        val type = o.str("type")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        val id = o.str("id")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        AddonCatalog(type, id, o.str("name")?.trim()?.ifBlank { null } ?: id, display(o))
    }

    /**
     * Où afficher un catalogue : un paramètre requis autre que `search`/`genre` le masque ; un `genre` requis sans options
     * aussi ; un `search` requis le réserve à la recherche ; sinon l'accueil.
     */
    fun display(cat: JsonObject): CatalogDisplay {
        val extras = (cat["extra"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        val required = extras.filter { it.bool("isRequired") == true }.map { it.str("name").orEmpty() to strings(it["options"]).isNotEmpty() } +
            strings(cat["extraRequired"]).map { it to false }
        return when {
            required.any { (n, _) -> n != "search" && n != "genre" } -> CatalogDisplay.Hidden
            required.any { (n, opts) -> n == "genre" && !opts } -> CatalogDisplay.Hidden
            required.any { (n, _) -> n == "search" } -> CatalogDisplay.SearchOnly
            else -> CatalogDisplay.Home
        }
    }

    private fun strings(v: JsonElement?): List<String> =
        (v as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.trim()?.ifEmpty { null } }

    /** Encodage d'un segment d'URL (lettres, chiffres et `-._~` gardés). */
    fun enc(s: String): String = buildString {
        for (b in s.encodeToByteArray()) {
            val c = b.toInt().toChar()
            if (c.isLetterOrDigit() && c.code < 128 || c in "-._~") append(c) else append('%').append(HEX[(b.toInt() shr 4) and 15]).append(HEX[b.toInt() and 15])
        }
    }

    private const val HEX = "0123456789ABCDEF"
}
