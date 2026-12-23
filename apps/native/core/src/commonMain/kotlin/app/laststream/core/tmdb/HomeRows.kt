package app.laststream.core.tmdb

import app.laststream.core.api.int
import app.laststream.core.api.str
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Contexte d'une rangée : région, date du jour (AAAA-MM-JJ), mois (1..12), âge maximal d'un profil enfant. */
data class RowContext(val region: String, val today: String, val kidMaxAge: Int? = null) {
    val month: Int get() = today.substring(5, 7).toIntOrNull() ?: 1
}

/** D'où viennent les titres d'une rangée (sous-ensemble des sources de apps/web/src/data/rows.ts). */
sealed interface RowSource {
    /** `discover/{movie|tv}` avec ces paramètres. */
    data class Discover(val type: MediaType, val params: (RowContext) -> Map<String, String>) : RowSource
    /** Liste TMDB toute faite (`movie/now_playing`, `trending/all/day`…). */
    data class TmdbList(val path: String, val type: MediaType? = null) : RowSource
    /** Top 10 du serveur (`/lt/top10/{movie|tv|all}`), déjà filtré sur les titres disponibles dans la région. */
    data class Top10(val scope: String) : RowSource
    /** Classiques libres de droits (`/lt/libres`). */
    data object Libres : RowSource
}

/** Rangée du registre. Titre en français et en anglais (textes des catalogues web). */
data class RowDef(
    val id: String,
    val fr: String,
    val en: String,
    val source: RowSource,
    val style: RowStyle = RowStyle.Posters,
    /** Titres à venir admis (sinon : déjà sortis seulement). */
    val upcoming: Boolean = false,
    /** Films uniquement en salle (« Au cinéma en ce moment »). */
    val cinema: Boolean = false,
    /** Rangée affichée seulement certains mois. */
    val months: Set<Int>? = null,
    val minItems: Int = MIN_ITEMS,
) {
    fun title(lang: String): String = if (lang == "en") en else fr
}

const val MIN_ITEMS = 8
const val ROW_MAX = 20

/**
 * Registre des rangées, port de apps/web/src/data/rows.ts (mêmes identifiants, titres et requêtes TMDB). Les rangées
 * personnalisées du web (« Parce que tu as regardé », personnes, fournisseurs, documentaires vérifiés auprès des
 * extensions, sagas) ne sont pas reprises : elles dépendent d'historiques ou de vérifications propres au navigateur.
 */
object HomeRows {
    private val POP = mapOf("sort_by" to "popularity.desc", "include_adult" to "false")
    private fun avail(c: RowContext) = mapOf("watch_region" to c.region, "with_watch_monetization_types" to "flatrate|free|ads|rent|buy")

    private fun movie(id: String, fr: String, en: String, extra: Partial = Partial(), p: (RowContext) -> Map<String, String> = { emptyMap() }) =
        RowDef(id, fr, en, RowSource.Discover(MediaType.Movie) { c -> POP + avail(c) + ("vote_count.gte" to "200") + p(c) }, months = extra.months)

    private fun tv(id: String, fr: String, en: String, p: (RowContext) -> Map<String, String> = { emptyMap() }) =
        RowDef(id, fr, en, RowSource.Discover(MediaType.Series) { c ->
            POP + avail(c) + mapOf("without_genres" to "10763,10767,10764", "vote_count.gte" to "100") + p(c)
        })

    private data class Partial(val months: Set<Int>? = null)

    val ADULT: List<RowDef> = listOf(
        movie("films", "Films populaires", "Popular movies"),
        tv("series", "Séries populaires", "Popular shows"),
        RowDef("libres", "Classiques libres", "Free classics", RowSource.Libres, minItems = 6),
        RowDef("top-series", "Top 10 séries de la semaine", "Top 10 series of the week", RowSource.Top10("tv"), RowStyle.Top10, minItems = 10),
        RowDef("cinema", "Au cinéma en ce moment", "In cinemas now", RowSource.TmdbList("movie/now_playing", MediaType.Movie), upcoming = true, cinema = true, minItems = 6),
        RowDef("top-films", "Top 10 films", "Top 10 movies", RowSource.Top10("movie"), RowStyle.Top10, minItems = 10),
        RowDef("trending-day", "Tendances aujourd’hui", "Trending today", RowSource.TmdbList("trending/all/day")),
        RowDef("soon-streaming", "Bientôt en streaming", "Coming soon to streaming", RowSource.TmdbList("movie/upcoming", MediaType.Movie), upcoming = true),
        movie("critics", "Acclamés par la critique", "Critically acclaimed") { mapOf("sort_by" to "vote_average.desc", "vote_average.gte" to "7.8", "vote_count.gte" to "2000") },
        movie("blockbusters", "Blockbusters", "Blockbusters") { mapOf("sort_by" to "revenue.desc", "vote_count.gte" to "1000") },
        movie("halloween", "Spécial Halloween", "Halloween special", Partial(setOf(10))) { mapOf("with_keywords" to "3335", "with_genres" to "27|53") },
        movie("noel", "Films de Noël", "Christmas movies", Partial(setOf(12))) { mapOf("with_keywords" to "207317") },
        movie("fr-comedies", "Comédies françaises", "French comedies") { mapOf("with_original_language" to "fr", "with_genres" to "35", "vote_count.gte" to "100") },
        movie("fr-cinema", "Cinéma français", "French cinema") { mapOf("with_original_language" to "fr", "vote_count.gte" to "200") },
        tv("fr-series", "Séries françaises", "French series") { mapOf("with_original_language" to "fr", "vote_count.gte" to "30") },
        movie("thrillers", "Polars et thrillers", "Crime and thrillers") { mapOf("with_genres" to "80|53", "vote_count.gte" to "300") },
        movie("gems", "Pépites méconnues", "Hidden gems") { mapOf("sort_by" to "vote_average.desc", "vote_average.gte" to "7.3", "vote_count.gte" to "150", "vote_count.lte" to "1500") },
        movie("psycho", "Thrillers psychologiques", "Psychological thrillers") { mapOf("with_genres" to "53,9648", "vote_count.gte" to "300") },
        movie("scifi", "Science-fiction", "Science fiction") { mapOf("with_genres" to "878", "vote_count.gte" to "300") },
        movie("fantasy", "Fantastique", "Fantasy") { mapOf("with_genres" to "14", "vote_count.gte" to "300") },
        movie("horror", "Horreur", "Horror") { mapOf("with_genres" to "27", "vote_count.gte" to "300") },
        movie("action", "Action et aventure", "Action and Adventure") { mapOf("with_genres" to "28|12", "vote_count.gte" to "300") },
        movie("comedy", "Comédies", "Comedies") { mapOf("with_genres" to "35", "vote_count.gte" to "300") },
        movie("romance", "Romance", "Romance") { mapOf("with_genres" to "10749", "vote_count.gte" to "300") },
        movie("drama", "Drames", "Dramas") { mapOf("with_genres" to "18", "vote_count.gte" to "500") },
        tv("miniseries", "Mini-séries", "Miniseries") { mapOf("with_type" to "2", "vote_count.gte" to "100") },
        tv("ended", "Séries terminées à binger", "Ended shows to binge") { mapOf("with_status" to "3", "sort_by" to "vote_average.desc", "vote_average.gte" to "7.5", "vote_count.gte" to "300") },
        tv("korean", "Séries coréennes", "Korean series") { mapOf("with_original_language" to "ko", "vote_count.gte" to "50") },
        tv("anime", "Anime", "Anime") { mapOf("with_genres" to "16", "with_original_language" to "ja", "vote_count.gte" to "100") },
    )

    private val HUB_EXTRA: List<RowDef> = listOf(
        tv("tv-drama", "Séries dramatiques", "Drama series") { mapOf("with_genres" to "18") },
        tv("tv-crime", "Séries policières", "Crime series") { mapOf("with_genres" to "80") },
        tv("tv-comedy", "Séries comiques", "Comedy series") { mapOf("with_genres" to "35") },
        tv("tv-scifi", "Science-fiction et fantastique", "Science fiction and fantasy") { mapOf("with_genres" to "10765") },
    )

    /** Valeur `certification.lte` de TMDB pour un âge maximal, par pays (apps/web/src/data/kid.ts). */
    private val CERT_LTE: Map<String, List<Pair<Int, String>>> = mapOf(
        "FR" to listOf(0 to "U", 10 to "10", 12 to "12", 16 to "16", 18 to "18"),
        "CH" to listOf(0 to "0", 10 to "10", 12 to "12", 16 to "16", 18 to "18"),
        "BE" to listOf(0 to "AL", 10 to "9", 12 to "12", 16 to "16", 18 to "16"),
        "LU" to listOf(0 to "0", 10 to "6", 12 to "12", 16 to "16", 18 to "18"),
        "CA" to listOf(0 to "G", 10 to "PG", 12 to "PG", 16 to "14A", 18 to "18A"),
    )

    fun certLteFor(region: String, maxAge: Int): String? {
        val table = CERT_LTE[region.uppercase()] ?: return null
        return (table.firstOrNull { maxAge <= it.first } ?: table.last()).second
    }

    /** Base des requêtes enfant : certification du pays (borne = âge du profil) et genres jeunesse. */
    fun kidBase(c: RowContext, type: MediaType, genres: String? = null, maxAge: Int? = null): Map<String, String> = buildMap {
        put("include_adult", "false")
        put("certification_country", c.region)
        put("with_genres", genres ?: if (type == MediaType.Series) "10762|16|10751" else "16|10751")
        put("sort_by", "popularity.desc")
        certLteFor(c.region, maxAge ?: c.kidMaxAge ?: 12)?.let { put("certification.lte", it) }
    }

    private fun kmovie(id: String, fr: String, en: String, genres: String? = null, p: (RowContext) -> Map<String, String> = { emptyMap() }) =
        RowDef(id, fr, en, RowSource.Discover(MediaType.Movie) { c -> kidBase(c, MediaType.Movie, genres) + p(c) })

    private fun ktv(id: String, fr: String, en: String, genres: String? = null, p: (RowContext) -> Map<String, String> = { emptyMap() }) =
        RowDef(id, fr, en, RowSource.Discover(MediaType.Series) { c -> kidBase(c, MediaType.Series, genres) + p(c) })

    val KID: List<RowDef> = listOf(
        kmovie("dessins", "Dessins animés", "Cartoons", "16"),
        kmovie("famille", "Films en famille", "Family movies", "10751"),
        ktv("jeunesse-series", "Séries jeunesse", "Kids’ series"),
        kmovie("nouveautes", "Nouveautés jeunesse", "New for kids") { c -> mapOf("sort_by" to "primary_release_date.desc", "primary_release_date.lte" to c.today, "vote_count.gte" to "20") },
        kmovie("classics", "Classiques animés", "Animated classics", "16") { mapOf("primary_release_date.lte" to "1999-12-31", "sort_by" to "vote_count.desc") },
        kmovie("adventures", "Aventures", "Adventures", "12,16|12,10751") { mapOf("vote_count.gte" to "200") },
        kmovie("family-comedies", "Comédies familiales", "Family comedies", "35,10751") { mapOf("vote_count.gte" to "200") },
        ktv("kid-anime", "Animés jeunesse", "Kids’ animation", "16") { mapOf("with_original_language" to "ja") },
        ktv("top-kids", "Top jeunesse", "Top for kids") { mapOf("sort_by" to "vote_average.desc", "vote_count.gte" to "300") },
    )

    private val ALL = ADULT + HUB_EXTRA + KID

    fun byId(id: String): RowDef? = ALL.firstOrNull { it.id == id }

    /** Rangées des pages Films et Séries du menu (mêmes listes que `HUBS` du web). */
    val MOVIES_HUB = listOf("films", "top-films", "cinema", "libres", "critics", "blockbusters", "fr-cinema", "action", "comedy", "drama", "thrillers", "scifi", "horror", "gems")
    val SERIES_HUB = listOf("series", "top-series", "fr-series", "tv-drama", "tv-crime", "tv-comedy", "tv-scifi", "ended", "miniseries", "korean", "anime")

    /** Rangées de l'accueil pour le profil, dans l'ordre (saisons appliquées). */
    fun homeRows(c: RowContext, kid: Boolean): List<RowDef> =
        (if (kid) KID else ADULT).filter { it.months == null || c.month in it.months }

    /** Genres « bruit » : actualités, talk-shows, téléréalité. */
    private val NOISE_GENRES = setOf(10763, 10767, 10764)

    /** Un titre passe le filtre qualité (hors genres « bruit » et seuil de votes minimal). */
    fun passesQuality(raw: JsonObject, type: MediaType): Boolean {
        val genres = (raw["genre_ids"] as? kotlinx.serialization.json.JsonArray).orEmpty()
            .mapNotNull { (it as? JsonPrimitive)?.content?.toIntOrNull() }
        if (genres.any { it in NOISE_GENRES }) return false
        val votes = raw.int("vote_count") ?: return true
        return votes >= if (type == MediaType.Series) 100 else 200
    }

    /**
     * Un titre de liste générique est écarté s'il relève du bruit ou s'il a trop peu de votes (films 200, séries 100), ou
     * (hors rangée « à venir ») s'il n'est pas encore sorti.
     */
    fun keep(raw: JsonObject, type: MediaType, row: RowDef, today: String, generic: Boolean): Boolean {
        val date = raw.str("release_date") ?: raw.str("first_air_date")
        if (!row.upcoming && !MovieAvailabilityRules.releasedByDate(date, today)) return false
        if (!generic) return true
        return passesQuality(raw, type)
    }
}
