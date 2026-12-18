package app.laststream.ui.screens.search

import app.laststream.core.model.CollectionCategory
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary

/** Filtre de type dans la recherche avancée (Tout / Films / Séries / Personnalités). */
enum class SearchMediaFilter { All, Movies, Series, People }

/** Tri des résultats de recherche. */
enum class SearchSort { Relevance, Popularity, Rating, Date }

/** État des filtres avancés de recherche. */
data class SearchFilters(
    val media: SearchMediaFilter = SearchMediaFilter.All,
    val genre: Int? = null,
    val decade: String? = null,
    val minRating: Int? = null,
    val serviceSlug: String? = null,
    val sort: SearchSort = SearchSort.Relevance,
) {
    val activeCount: Int
        get() = listOf(
            media != SearchMediaFilter.All,
            genre != null,
            decade != null,
            minRating != null,
            serviceSlug != null,
            sort != SearchSort.Relevance,
        ).count { it }

    val hasActiveFilters: Boolean get() = activeCount > 0

    val hasDiscoverCriteria: Boolean
        get() = genre != null || decade != null || minRating != null || serviceSlug != null ||
            media == SearchMediaFilter.Movies || media == SearchMediaFilter.Series
}

/** Studio proposé en exploration rapide lorsque le champ de recherche est vide. */
data class SearchStudioItem(
    val id: String,
    val name: String,
    val query: String,
    val logoUrl: String? = null,
    val gradientStart: Long = 0xFF1A2238,
    val gradientEnd: Long = 0xFF2B3A67,
)

/** Humeur proposée en exploration rapide (applique des filtres de découverte). */
data class SearchMoodItem(
    val id: String,
    val fr: String,
    val en: String,
    val genreMovie: Int,
    val minRating: Int? = null,
    val decade: String? = null,
)

/**
 * Logique pure de recherche avancée, classement, détection de studios et exploration (sans Compose).
 * Références web : `searchRank.ts`, `searchStudio.ts`, `searchExplore.ts`.
 */
object SearchExploreModel {
    const val PAGE_SIZE: Int = 18

    val STUDIOS: List<SearchStudioItem> = listOf(
        SearchStudioItem(
            id = "disney",
            name = "Disney",
            query = "Disney",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/399ea613.webp",
            gradientStart = 0xFF0A1B4D,
            gradientEnd = 0xFF1C4ED8,
        ),
        SearchStudioItem(
            id = "pixar",
            name = "Pixar",
            query = "Pixar",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/01ca52c7.webp",
            gradientStart = 0xFF112036,
            gradientEnd = 0xFF2A5885,
        ),
        SearchStudioItem(
            id = "ghibli",
            name = "Studio Ghibli",
            query = "Ghibli",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/5072d59e.webp",
            gradientStart = 0xFF0E3847,
            gradientEnd = 0xFF1E7B8F,
        ),
        SearchStudioItem(
            id = "a24",
            name = "A24",
            query = "A24",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/59095acb.webp",
            gradientStart = 0xFF141418,
            gradientEnd = 0xFF34343D,
        ),
        SearchStudioItem(
            id = "marvel",
            name = "Marvel",
            query = "Marvel",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/67a54fdf.webp",
            gradientStart = 0xFF5C0A10,
            gradientEnd = 0xFFB91C1C,
        ),
        SearchStudioItem(
            id = "warner",
            name = "Warner Bros.",
            query = "Warner",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/532da5e0.webp",
            gradientStart = 0xFF0C1F42,
            gradientEnd = 0xFF1E40AF,
        ),
        SearchStudioItem(
            id = "dreamworks",
            name = "DreamWorks",
            query = "DreamWorks",
            logoUrl = "https://raw.githubusercontent.com/ImKaptain/nuvio-art/main/art/studios/dreamworks-pictures/dreamworks-pictures-cover.png",
            gradientStart = 0xFF10204A,
            gradientEnd = 0xFF335599,
        ),
        SearchStudioItem(
            id = "hbo",
            name = "HBO",
            query = "HBO",
            logoUrl = "https://imkaptain.github.io/nuvio-assets/assets/images/b59babf1.webp",
            gradientStart = 0xFF1A0F33,
            gradientEnd = 0xFF4C1D95,
        ),
    )

    val MOODS: List<SearchMoodItem> = listOf(
        SearchMoodItem("thrills", "Frissons", "Thrills", genreMovie = 53, minRating = 7),
        SearchMoodItem("comedy", "Comédie", "Comedy", genreMovie = 35),
        SearchMoodItem("scifi", "Science-fiction", "Sci-Fi", genreMovie = 878, minRating = 7),
        SearchMoodItem("animation", "Animation", "Animation", genreMovie = 16),
        SearchMoodItem("family", "En famille", "Family", genreMovie = 10751),
        SearchMoodItem("romance", "Romance", "Romance", genreMovie = 10749),
        SearchMoodItem("documentary", "Documentaire", "Documentary", genreMovie = 99, minRating = 7),
        SearchMoodItem("classics", "Classiques 80-90", "80s-90s Classics", genreMovie = 18, decade = "1990", minRating = 7),
    )

    private val FILLER_WORDS = setOf(
        "tous", "toutes", "tout", "les", "le", "la", "l", "des", "de", "du", "d", "un", "une", "et", "en",
        "par", "avec", "film", "films", "serie", "series", "studio", "studios", "animation",
        "all", "the", "of", "by", "from", "movie", "movies", "show", "shows", "list",
    )

    private val DESCRIBE_CUES = setOf(
        "qui", "que", "avec", "ou", "dont", "quand", "parle", "raconte", "histoire", "film", "serie",
        "annees", "acteur", "actrice", "personnage", "ambiance", "genre",
        "who", "with", "where", "which", "when", "about", "movie", "series", "story", "character",
    )

    private val DECADE_REGEX = Regex("""^(?:\d0s|(?:19|20)\d\d|[1-9]0)$""")

    /** Forme comparable : minuscules, sans accents, sans ponctuation. */
    fun normTitle(text: String): String =
        Collections.normalize(text)
            .replace(Regex("""[^a-z0-9]+"""), " ")
            .trim()

    /** Correspondance de titre (searchRank.ts) : 100 exact, 60 préfixe, 35 tous les mots, 20 contient, 0 sinon. */
    fun titleMatch(title: String, query: String): Int {
        val q = normTitle(query)
        val t = normTitle(title)
        if (q.isEmpty() || t.isEmpty()) return 0
        val qWords = q.split(' ')
        val tWords = t.split(' ')
        return when {
            t == q -> 100
            t.startsWith(q) -> 60
            qWords.all { it in tWords } -> 35
            t.contains(q) -> 20
            else -> 0
        }
    }

    /** Nom de studio exploitable extrait d'une requête (« tous les films de Disney » → « disney »). */
    fun studioCandidate(query: String): String? {
        val norm = normTitle(query)
        val words = norm.split(' ').filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        val okRaw = norm.length >= 3 && words.size <= 3 && words.none { it in FILLER_WORDS }
        if (okRaw) return query.trim()
        val rest = words.filterNot { it in FILLER_WORDS }
        val joined = rest.joinToString(" ")
        return if (joined.length >= 3 && rest.size <= 3) joined else null
    }

    /** Vrai si chaque mot de la requête commence un mot du nom de société (searchStudio.ts). */
    fun companyMatches(companyName: String, query: String): Boolean {
        val cWords = normTitle(companyName).split(' ').filter { it.isNotEmpty() }
        val qWords = normTitle(query).split(' ').filter { it.isNotEmpty() }
        if (cWords.isEmpty() || qWords.isEmpty()) return false
        return qWords.all { qw -> cWords.any { cw -> cw.startsWith(qw) } }
    }

    /** Vrai si la requête ressemble à une description en langage naturel (searchRank.ts). */
    fun looksLikeDescription(query: String): Boolean {
        val words = normTitle(query).split(' ').filter { it.isNotEmpty() }
        if (words.size >= 7) return true
        if (words.size < 4) return false
        return words.any { it in DESCRIBE_CUES || DECADE_REGEX.matches(it) }
    }

    /** Collections du catalogue correspondant à la requête (searchExplore.ts). */
    fun matchingCollections(query: String, categories: List<CollectionCategory> = Collections.catalog): List<CollectionFolder> {
        if (normTitle(query).length < 2) return emptyList()
        return Collections.search(categories, query = query).flatMap { it.folders }.distinctBy { it.id }.take(12)
    }

    /** Filtre et trie les résultats localement (type, décennie, note min, tri). */
    fun applyFilters(items: List<TitleSummary>, query: String, filters: SearchFilters): List<TitleSummary> {
        val filtered = items
            .distinctBy { "${it.type}:${it.id}" }
            .filter { matchesMedia(it, filters.media) }
            .filter { matchesDecade(it.year, filters.decade) }
            .filter { filters.minRating == null || (it.rating ?: 0.0) >= filters.minRating }

        return when (filters.sort) {
            SearchSort.Relevance -> if (query.isBlank()) {
                filtered
            } else {
                filtered.sortedWith(compareByDescending<TitleSummary> { titleMatch(it.title, query) }.thenByDescending { it.rating ?: 0.0 })
            }
            SearchSort.Popularity -> filtered
            SearchSort.Rating -> filtered.sortedByDescending { it.rating ?: -1.0 }
            SearchSort.Date -> filtered.sortedByDescending { it.year ?: 0 }
        }
    }

    private fun matchesMedia(item: TitleSummary, media: SearchMediaFilter): Boolean = when (media) {
        SearchMediaFilter.All -> true
        SearchMediaFilter.Movies -> item.type == MediaType.Movie
        SearchMediaFilter.Series -> item.type == MediaType.Series
        SearchMediaFilter.People -> false
    }

    private fun matchesDecade(year: Int?, decade: String?): Boolean {
        if (decade == null) return true
        if (year == null) return false
        if (decade == "before") return year <= 1969
        val start = decade.toIntOrNull() ?: return true
        return year in start..(start + 9)
    }

    /** Convertit les filtres actifs en [DiscoverQuery] pour l'appel `discovery.discover(query, page)`. */
    fun toDiscoverQuery(filters: SearchFilters, services: List<StreamingService>): DiscoverQuery {
        val media = if (filters.media == SearchMediaFilter.Series) MediaType.Series else MediaType.Movie
        val providers = filters.serviceSlug?.let { slug ->
            services.firstOrNull { it.slug == slug }?.ids?.joinToString("|")
        }
        val sort = when (filters.sort) {
            SearchSort.Rating -> "rating"
            SearchSort.Date -> "recent"
            else -> "popularity"
        }
        return DiscoverQuery(
            media = media,
            genre = filters.genre,
            decade = filters.decade,
            minRating = filters.minRating,
            providers = providers,
            sort = sort,
        )
    }

    /** Découpe une liste paginée côté client : renvoie `(trancheVisible, resteDesElements)`. */
    fun paginate(items: List<TitleSummary>, visibleCount: Int): Pair<List<TitleSummary>, Boolean> {
        val limit = visibleCount.coerceAtLeast(PAGE_SIZE)
        return items.take(limit) to (items.size > limit)
    }

    fun mediaLabel(media: SearchMediaFilter, french: Boolean): String = when (media) {
        SearchMediaFilter.All -> if (french) "Tout" else "All"
        SearchMediaFilter.Movies -> if (french) "Films" else "Movies"
        SearchMediaFilter.Series -> if (french) "Séries" else "Series"
        SearchMediaFilter.People -> if (french) "Personnalités" else "People"
    }

    fun sortLabel(sort: SearchSort, french: Boolean): String = when (sort) {
        SearchSort.Relevance -> if (french) "Pertinence" else "Relevance"
        SearchSort.Popularity -> if (french) "Popularité" else "Popularity"
        SearchSort.Rating -> if (french) "Note" else "Rating"
        SearchSort.Date -> if (french) "Date" else "Date"
    }

    fun decadeLabel(decade: String, french: Boolean): String = when (decade) {
        "before" -> if (french) "Avant 1970" else "Before 1970"
        else -> if (french) "Années $decade" else "${decade}s"
    }

    fun moodLabel(mood: SearchMoodItem, french: Boolean): String = if (french) mood.fr else mood.en

    fun genreLabel(key: String, french: Boolean): String = GENRE_LABELS[key]?.let { if (french) it.first else it.second } ?: key

    private val GENRE_LABELS: Map<String, Pair<String, String>> = mapOf(
        "action" to ("Action" to "Action"),
        "adventure" to ("Aventure" to "Adventure"),
        "animation" to ("Animation" to "Animation"),
        "comedy" to ("Comédie" to "Comedy"),
        "crime" to ("Policier" to "Crime"),
        "documentary" to ("Documentaire" to "Documentary"),
        "drama" to ("Drame" to "Drama"),
        "family" to ("Famille" to "Family"),
        "fantasy" to ("Fantastique" to "Fantasy"),
        "war" to ("Guerre" to "War"),
        "history" to ("Histoire" to "History"),
        "horror" to ("Horreur" to "Horror"),
        "music" to ("Musique" to "Music"),
        "mystery" to ("Mystère" to "Mystery"),
        "romance" to ("Romance" to "Romance"),
        "scifi" to ("Sci-Fi" to "Sci-Fi"),
        "thriller" to ("Thriller" to "Thriller"),
        "western" to ("Western" to "Western"),
    )
}
