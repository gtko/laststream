package app.laststream.core.model

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

// Collections (web : data/collections/catalog.ts et engine.ts) : catalogue embarqué, recherche du hub et requêtes TMDB
// de chaque source d'un dossier. Pur : la date du jour et la région sont passées en paramètre.

/** Une source TMDB d'un dossier : discover, société (discover avec `with_companies`) ou saga (`collection/{id}`). */
data class CollectionSource(
    val kind: Char,
    val media: MediaType,
    val name: String? = null,
    val sort: String? = null,
    val id: Int? = null,
    val filters: Map<String, String> = emptyMap(),
)

/** Dossier : couverture (logo déjà incrusté pour les services), [gif] joué au survol / focus, [logo] seul sans couverture. */
data class CollectionFolder(
    val id: String,
    val title: String,
    val cover: String?,
    val sources: List<CollectionSource>,
    val categoryId: String = "",
    val gif: String? = null,
    val logo: String? = null,
)
data class CollectionCategory(val id: String, val title: String, val folders: List<CollectionFolder>)

/** Requête TMDB : chemin relatif (`discover/movie`, `collection/10`) et paramètres. */
data class TmdbQuery(val path: String, val params: Map<String, String> = emptyMap())

object Collections {
    const val SERVICES_CATEGORY = "collection-ERFS5GWK"
    const val SAGAS_CATEGORY = "collection-8EYK6R4X"
    private const val WATCH_TYPES = "flatrate|free|ads"

    /** Catalogue embarqué (lu une fois). */
    val catalog: List<CollectionCategory> by lazy { parse(CollectionsData.chunks.joinToString("")) }

    /** Dossiers des services de streaming (`serviceFolders` du web), tuiles de l'accueil. */
    fun serviceFolders(categories: List<CollectionCategory>): List<CollectionFolder> =
        categories.firstOrNull { it.id == SERVICES_CATEGORY }?.folders.orEmpty()

    /**
     * Rangées de collections du jour de l'accueil (`rotatingRows` du web) : [rows] catégories (hors services, au moins 4
     * dossiers), [perRow] dossiers chacune, tirées par un mélange mulberry32 sur le jour (aaaammjj) : même choix toute la
     * journée.
     */
    fun rotatingRows(categories: List<CollectionCategory>, today: CivilDate, rows: Int = 3, perRow: Int = 12): List<CollectionCategory> {
        val seed = today.year * 10000 + today.month * 100 + today.day
        val pool = categories.filter { it.id != SERVICES_CATEGORY && it.folders.size >= 4 }
        return dayShuffle(pool, seed).take(rows).mapIndexed { i, c -> c.copy(folders = dayShuffle(c.folders, seed + i + 1).take(perRow)) }
    }

    /** Mélange déterministe du web (`seededShuffle` de catalog.ts : mulberry32 sur une graine entière). */
    fun <T> dayShuffle(items: List<T>, seed: Int): List<T> {
        var a = seed
        fun rnd(): Double {
            a += 0x6d2b79f5
            var x = a
            x = (x xor (x ushr 15)) * (x or 1)
            x = x xor (x + (x xor (x ushr 7)) * (x or 61))
            return (x xor (x ushr 14)).toUInt().toDouble() / 4294967296.0
        }
        val out = items.toMutableList()
        for (i in out.size - 1 downTo 1) {
            val j = (rnd() * (i + 1)).toInt()
            val tmp = out[i]
            out[i] = out[j]
            out[j] = tmp
        }
        return out
    }

    fun folder(id: String): CollectionFolder? = catalog.firstNotNullOfOrNull { c -> c.folders.firstOrNull { it.id == id } }

    /** JSON compact du catalogue → catégories ; un dossier sans source est retiré, une catégorie vide aussi. */
    fun parse(json: String): List<CollectionCategory> {
        val root = runCatching { Json.parseToJsonElement(json) as? JsonArray }.getOrNull() ?: return emptyList()
        return root.filterIsInstance<JsonObject>().mapNotNull { c ->
            val id = c.s("id") ?: return@mapNotNull null
            val folders = (c["f"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { folderOf(it, id) }
            if (folders.isEmpty()) null else CollectionCategory(id, c.s("t") ?: id, folders)
        }
    }

    private fun folderOf(f: JsonObject, category: String): CollectionFolder? {
        val id = f.s("id") ?: return null
        val sources = (f["s"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull(::sourceOf)
        if (sources.isEmpty()) return null
        fun url(k: String) = f.s(k)?.takeIf { it.startsWith("https://") }
        return CollectionFolder(id, f.s("t") ?: id, url("c"), sources, category, url("g"), url("l"))
    }

    private fun sourceOf(s: JsonObject): CollectionSource? {
        val kind = s.s("k")?.firstOrNull()?.takeIf { it in "DCO" } ?: return null
        val filters = (s["f"] as? JsonObject).orEmpty().mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }.toMap()
        return CollectionSource(kind, if (s.s("m") == "t") MediaType.Series else MediaType.Movie, s.s("n"), s.s("o"), (s["i"] as? JsonPrimitive)?.intOrNull, filters)
    }

    private fun JsonObject.s(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }

    /** Minuscules sans accents (« Réalisateurs » se trouve avec « realisateur »). */
    fun normalize(s: String): String = s.lowercase().map { c -> ACCENTS[c] ?: c }.joinToString("").trim()

    private val ACCENTS: Map<Char, Char> = "àâäáãåçéèêëíìîïñóòôöõúùûüýÿœ".zip("aaaaaaceeeeiiiinooooouuuuyyo").toMap()

    /** Catégories (ou une seule) et dossiers qui correspondent à la recherche (nom du dossier, de la catégorie, d'une source). */
    fun search(categories: List<CollectionCategory>, category: String? = null, query: String = ""): List<CollectionCategory> {
        val q = normalize(query)
        return categories.filter { category == null || it.id == category }.mapNotNull { c ->
            val hit = q.isNotEmpty() && normalize(c.title).contains(q)
            val folders = if (q.isEmpty() || hit) c.folders else c.folders.filter { f ->
                normalize(f.title).contains(q) || f.sources.any { s -> s.name?.let { normalize(it).contains(q) } == true }
            }
            if (folders.isEmpty()) null else c.copy(folders = folders)
        }
    }

    private fun dateKey(media: MediaType) = if (media == MediaType.Series) "first_air_date" else "primary_release_date"

    /** Filtres d'une source → paramètres discover de TMDB ; les titres non sortis sont exclus (borne haute = aujourd'hui). */
    fun mapFilters(f: Map<String, String>, media: MediaType, region: String, today: CivilDate): Map<String, String> = buildMap {
        val tv = media == MediaType.Series
        FILTER_KEYS.forEach { (from, to) -> f[from]?.takeIf { it.isNotEmpty() }?.let { put(to, it) } }
        if (tv) f["withNetworks"]?.let { put("with_networks", it) }
        val gte = f["releaseDateGte"] ?: f["releasedWithinDays"]?.toIntOrNull()?.let { today.plusDays(-it).iso }
        gte?.let { put("${dateKey(media)}.gte", it) }
        f["airedWithinDays"]?.toIntOrNull()?.takeIf { tv }?.let {
            put("air_date.gte", today.plusDays(-it).iso)
            put("air_date.lte", today.iso)
        }
        val lte = f["releaseDateLte"]?.takeIf { it < today.iso } ?: today.iso
        put("${dateKey(media)}.lte", lte)
        f["year"]?.let { put(if (tv) "first_air_date_year" else "primary_release_year", it) }
        if (f["withWatchProviders"] != null || f["watchRegion"] != null) put("watch_region", region)
        f["withWatchProviders"]?.let {
            put("with_watch_providers", it)
            put("with_watch_monetization_types", WATCH_TYPES)
        }
    }

    private val FILTER_KEYS = listOf(
        "voteCountGte" to "vote_count.gte", "voteAverageGte" to "vote_average.gte", "withOriginalLanguage" to "with_original_language",
        "withGenres" to "with_genres", "withoutGenres" to "without_genres", "withKeywords" to "with_keywords",
        "withoutKeywords" to "without_keywords", "withCast" to "with_cast", "withCrew" to "with_crew",
        "withOriginCountry" to "with_origin_country", "withCompanies" to "with_companies",
    )

    /** Tri TMDB d'une source ; les valeurs propres au catalogue (original, rank…) donnent la popularité. */
    fun sourceSort(sort: String?, media: MediaType): String {
        val m = sort?.let { Regex("""^(popularity|vote_average|vote_count|revenue|primary_release_date|first_air_date)\.(asc|desc)$""").find(it) }
        return when {
            m != null && m.groupValues[1].endsWith("date") -> "${dateKey(media)}.${m.groupValues[2]}"
            m != null -> sort
            sort == "released" -> "${dateKey(media)}.desc"
            else -> "popularity.desc"
        }
    }

    /** Requête TMDB d'une source pour une page ; null si la source n'a pas de page à ce rang. */
    fun request(src: CollectionSource, page: Int, region: String, today: CivilDate): TmdbQuery? = when (src.kind) {
        'O' -> if (src.id != null && page == 1) TmdbQuery("collection/${src.id}") else null
        'C' -> src.id?.let { discover(src.copy(filters = src.filters + ("withCompanies" to it.toString())), page, region, today) }
        else -> discover(src, page, region, today)
    }

    private fun discover(src: CollectionSource, page: Int, region: String, today: CivilDate): TmdbQuery {
        val params = mapFilters(src.filters, src.media, region, today).toMutableMap()
        params["sort_by"] = sourceSort(src.sort, src.media)
        if (params.getValue("sort_by").startsWith("vote_average") && "vote_count.gte" !in params) {
            params["vote_count.gte"] = if (src.media == MediaType.Series) "150" else "300"
        }
        params["include_adult"] = "false"
        params["page"] = page.toString()
        return TmdbQuery("discover/${if (src.media == MediaType.Series) "tv" else "movie"}", params)
    }

    /** Alterne les listes (une de chaque à tour de rôle) pour qu'aucune source ne domine. */
    fun <T> interleave(lists: List<List<T>>): List<T> {
        val out = mutableListOf<T>()
        val max = lists.maxOfOrNull { it.size } ?: 0
        for (i in 0 until max) for (l in lists) l.getOrNull(i)?.let { out += it }
        return out
    }
}
