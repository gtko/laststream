package app.laststream.ui.screens.search

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary

/**
 * Règles pures de parité Tauri/Web pour la recherche : suggestions en direct, meilleur résultat,
 * compteurs de filtres, recherches récentes et détection d'en-tête studio.
 */
object SearchParityModel {
    const val RECENT_KEY: String = "laststream.search.recent"
    const val RECENT_MAX: Int = 8
    const val SUGGEST_MAX: Int = 5
    private const val BEST_MIN_SCORE: Int = 60

    /** Top [limit] suggestions de titres en direct (>= 2 caractères, préfixe puis mot-préfixe, sans doublons). */
    fun suggestionsFor(
        query: String,
        primary: List<TitleSummary>,
        fallback: List<TitleSummary> = emptyList(),
        limit: Int = SUGGEST_MAX,
    ): List<String> {
        val needle = SearchExploreModel.normTitle(query)
        if (needle.length < 2) return emptyList()
        val seen = mutableSetOf(needle)
        val scored = mutableListOf<Pair<String, Int>>()
        for (item in primary + fallback) {
            val title = item.title.trim()
            val norm = SearchExploreModel.normTitle(title)
            if (title.isEmpty() || !seen.add(norm)) continue
            val rank = when {
                norm.startsWith(needle) -> 0
                norm.split(' ').any { it.startsWith(needle) } -> 1
                else -> -1
            }
            if (rank >= 0) scored.add(title to rank)
        }
        return scored.sortedBy { it.second }.take(limit).map { it.first }
    }

    /** Sélectionne le « Meilleur résultat » si le premier titre classé correspond exactement ou par préfixe. */
    fun pickBest(items: List<TitleSummary>, query: String): TitleSummary? {
        if (query.isBlank()) return null
        val first = items.firstOrNull() ?: return null
        return if (SearchExploreModel.titleMatch(first.title, query) >= BEST_MIN_SCORE) first else null
    }

    /** Compteurs par catégorie pour les pastilles `Tout`, `Films`, `Séries`, `Personnalités`. */
    fun mediaCounts(items: List<TitleSummary>): Map<SearchMediaFilter, Int> {
        val distinct = items.distinctBy { "${it.type}:${it.id}" }
        val movies = distinct.count { it.type == MediaType.Movie }
        val series = distinct.count { it.type == MediaType.Series }
        return mapOf(
            SearchMediaFilter.All to (movies + series),
            SearchMediaFilter.Movies to movies,
            SearchMediaFilter.Series to series,
            SearchMediaFilter.People to 0,
        )
    }

    /** Formate un compteur de pastille (`39+` si d'autres pages existent, `5` sinon). */
    fun formatCount(count: Int, hasMore: Boolean): String = if (hasMore && count > 0) "$count+" else count.toString()

    /** Libellé studio affiché pour la section « Films <Studio> » si la requête cible un studio connu. */
    fun studioHeader(query: String, items: List<TitleSummary>): String? {
        val candidate = SearchExploreModel.studioCandidate(query) ?: return null
        if (items.none { it.type == MediaType.Movie }) return null
        val known = SearchExploreModel.STUDIOS.firstOrNull {
            SearchExploreModel.companyMatches(it.name, candidate) || SearchExploreModel.companyMatches(it.query, candidate)
        }
        return known?.name
    }

    /** Lit les recherches récentes persistées (séparées par retour ligne). */
    fun parseRecent(raw: String?): List<String> =
        raw.orEmpty().lineSequence().map { it.trim() }.filter { it.length >= 2 }.distinctBy { it.lowercase() }.take(RECENT_MAX).toList()

    /** Ajoute une requête en tête des recherches récentes (dédoublonnée, max [RECENT_MAX]). */
    fun recordRecent(current: List<String>, query: String): List<String> {
        val clean = query.trim()
        if (clean.length < 2) return current
        val rest = current.filterNot { it.equals(clean, ignoreCase = true) }
        return (listOf(clean) + rest).take(RECENT_MAX)
    }

    /** Sérialise les recherches récentes pour `Settings`. */
    fun encodeRecent(list: List<String>): String = list.take(RECENT_MAX).joinToString("\n")

    /** Parse un code couleur `#RRGGBB` en ARGB 32 bits. */
    fun parseHexColor(hex: String, fallback: Long = 0xFF1E2433): Long {
        val clean = hex.trim().removePrefix("#")
        if (clean.length != 6) return fallback
        val rgb = clean.toLongOrNull(16) ?: return fallback
        return 0xFF000000L or rgb
    }
}
