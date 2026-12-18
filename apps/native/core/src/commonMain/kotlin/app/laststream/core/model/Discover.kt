package app.laststream.core.model

import kotlinx.serialization.Serializable

// Découvrir (web : ui/discover.ts) et services de streaming (ui/services.ts) : listes de choix et requêtes discover. Pur.

/** Genre de la page Découvrir : clé de libellé (DiscoveryText.genre), identifiants film et série. */
data class DiscoverGenre(val key: String, val movie: Int, val tv: Int?)

/** Choix « Explorer à ta façon » : type, genre (identifiant TMDB), décennie (« 2010 », « before »), pays, note, service, tri. */
@Serializable
data class DiscoverQuery(
    val media: MediaType = MediaType.Movie,
    val genre: Int? = null,
    val decade: String? = null,
    val country: String? = null,
    val minRating: Int? = null,
    val providers: String? = null,
    val sort: String = "popularity",
)

/** Service de streaming affiché (tuile, page service) : identifiants TMDB des fournisseurs regroupés. */
@Serializable
data class StreamingService(val slug: String, val name: String, val color: String, val outline: Boolean, val ids: List<Int>, val logoUrl: String? = null)

/** Fournisseur TMDB (`watch/providers/{type}`). */
data class WatchProvider(val id: Int, val name: String, val logoPath: String?, val priority: Int = 999)

/** Rangée d'une page service : clé de titre (DiscoveryText.serviceRow), vignettes larges, paramètres discover. */
data class ServiceRowDef(val key: String, val land: Boolean, val params: Map<String, String>)

object Discover {
    val GENRES = listOf(
        DiscoverGenre("action", 28, 10759), DiscoverGenre("adventure", 12, 10759), DiscoverGenre("animation", 16, 16),
        DiscoverGenre("comedy", 35, 35), DiscoverGenre("crime", 80, 80), DiscoverGenre("documentary", 99, 99),
        DiscoverGenre("drama", 18, 18), DiscoverGenre("family", 10751, 10751), DiscoverGenre("fantasy", 14, 10765),
        DiscoverGenre("war", 10752, 10768), DiscoverGenre("history", 36, null), DiscoverGenre("horror", 27, null),
        DiscoverGenre("music", 10402, null), DiscoverGenre("mystery", 9648, 9648), DiscoverGenre("romance", 10749, null),
        DiscoverGenre("scifi", 878, 10765), DiscoverGenre("thriller", 53, null), DiscoverGenre("western", 37, 37),
    )
    val DECADES = listOf("2020", "2010", "2000", "1990", "1980", "1970", "before")
    val COUNTRIES = listOf("FR", "US", "GB", "CA", "DE", "ES", "IT", "JP", "KR", "CN", "IN", "SE", "MX", "BR")
    val RATINGS = listOf(6, 7, 8)
    val SORTS = listOf("popularity", "rating", "recent")

    /** Genres proposés pour un type, un seul par identifiant (Action / Aventure partagent 10759 en série). */
    fun genresFor(media: MediaType): List<Pair<String, Int>> =
        GENRES.mapNotNull { g -> (if (media == MediaType.Series) g.tv else g.movie)?.let { g.key to it } }.distinctBy { it.second }

    /** Paramètres TMDB discover d'une sélection (borne haute : aujourd'hui, titres non sortis exclus). */
    fun params(q: DiscoverQuery, page: Int, region: String, today: CivilDate): Map<String, String> = buildMap {
        val tv = q.media == MediaType.Series
        val date = if (tv) "first_air_date" else "primary_release_date"
        put("vote_count.gte", if (tv) "50" else "100")
        q.genre?.let { put("with_genres", it.toString()) }
        putAll(dateRange(q.decade, date, today))
        q.country?.let { put("with_origin_country", it) }
        q.minRating?.let { put("vote_average.gte", it.toString()) }
        q.providers?.let {
            put("watch_region", region)
            put("with_watch_providers", it)
            put("with_watch_monetization_types", "flatrate|free|ads")
        }
        put("sort_by", sortParam(q.sort, q.media))
        if (q.sort == "rating") put("vote_count.gte", if (tv) "150" else "300")
        put("include_adult", "false")
        put("page", page.toString())
    }

    /** Bornes de dates d'une décennie (« 2010 », « before »), jamais au-delà d'aujourd'hui. */
    fun dateRange(decade: String?, date: String, today: CivilDate): Map<String, String> = when {
        decade == "before" -> mapOf("$date.lte" to "1969-12-31")
        decade != null && Regex("""^\d{4}$""").matches(decade) -> {
            val end = "${decade.toInt() + 9}-12-31"
            mapOf("$date.gte" to "$decade-01-01", "$date.lte" to if (end < today.iso) end else today.iso)
        }
        else -> mapOf("$date.lte" to today.iso)
    }

    fun sortParam(sort: String, media: MediaType): String = when (sort) {
        "rating" -> "vote_average.desc"
        "recent" -> (if (media == MediaType.Series) "first_air_date" else "primary_release_date") + ".desc"
        else -> "popularity.desc"
    }

    private data class ServiceDef(val slug: String, val label: String, val re: Regex, val color: String, val outline: Boolean = false)

    private val SERVICES = listOf(
        ServiceDef("netflix", "Netflix", Regex("^netflix"), "#E50914"),
        ServiceDef("prime-video", "Prime Video", Regex("^(amazon )?prime video"), "#00A8E1"),
        ServiceDef("disney-plus", "Disney+", Regex("^disney"), "#113CCF"),
        ServiceDef("canal-plus", "Canal+", Regex("^canal\\+"), "#000000", outline = true),
        ServiceDef("apple-tv-plus", "Apple TV+", Regex("^apple tv"), "#1D1D1F"),
        ServiceDef("max", "Max", Regex("^(hbo )?max\\b"), "#002BE7"),
        ServiceDef("paramount-plus", "Paramount+", Regex("^paramount"), "#0064FF"),
        ServiceDef("crunchyroll", "Crunchyroll", Regex("^crunchyroll"), "#F47521"),
        ServiceDef("ocs", "OCS", Regex("^ocs"), "#17151f"),
        ServiceDef("adn", "ADN", Regex("^(adn|animation digital)"), "#17151f"),
        ServiceDef("france-tv", "France TV", Regex("^france[ .]?tv"), "#17151f"),
        ServiceDef("arte", "Arte", Regex("^arte"), "#17151f"),
        ServiceDef("mubi", "MUBI", Regex("^mubi"), "#17151f"),
        ServiceDef("pluto-tv", "Pluto TV", Regex("^pluto"), "#17151f"),
    )

    /** Fournisseurs TMDB → services connus, dans l'ordre du web ; logo : le nom le plus court qui a un logo. */
    fun services(providers: List<WatchProvider>, logo: (String) -> String?): List<StreamingService> = SERVICES.mapNotNull { def ->
        val found = providers.distinctBy { it.id }.filter { def.re.containsMatchIn(it.name.lowercase()) }.sortedBy { it.priority }
        if (found.isEmpty()) return@mapNotNull null
        val logoPv = found.filter { it.logoPath != null }.minByOrNull { it.name.length }
        val cover = Collections.serviceCoverBySlug(def.slug) ?: logoPv?.logoPath?.let(logo)
        StreamingService(def.slug, def.label, def.color, def.outline, found.map { it.id }, cover)
    }

    private val SERVICE_GENRES = listOf(
        Triple("action", "28", "10759"), Triple("comedy", "35", "35"), Triple("drama", "18", "18"), Triple("scifi", "878", "10765"),
        Triple("thriller", "53", "80|9648"), Triple("animation", "16", "16"), Triple("documentary", "99", "99"),
        Triple("family", "10751", "10751"), Triple("horror", "27", null), Triple("romance", "10749", null),
    )

    /** Rangées d'une page service : Top du moment, Nouveautés, Les mieux notés, puis un genre par rangée. */
    fun serviceRows(media: MediaType, today: CivilDate): List<ServiceRowDef> {
        val tv = media == MediaType.Series
        val date = if (tv) "first_air_date" else "primary_release_date"
        return listOf(
            ServiceRowDef("top", true, mapOf("sort_by" to "popularity.desc")),
            ServiceRowDef("new", false, mapOf("sort_by" to "$date.desc", "$date.lte" to today.iso)),
            ServiceRowDef("best", false, mapOf("sort_by" to "vote_average.desc", "vote_count.gte" to "300")),
        ) + SERVICE_GENRES.mapNotNull { (key, m, t) ->
            (if (tv) t else m)?.let { ServiceRowDef(key, false, mapOf("sort_by" to "popularity.desc", "with_genres" to it)) }
        }
    }

    /** Paramètres complets d'une rangée de service. */
    fun serviceParams(svc: StreamingService, row: ServiceRowDef, region: String): Map<String, String> = row.params + mapOf(
        "watch_region" to region, "with_watch_providers" to svc.ids.joinToString("|"),
        "with_watch_monetization_types" to "flatrate|free|ads", "include_adult" to "false", "page" to "1",
    )
}
