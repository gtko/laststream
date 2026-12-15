package app.laststream.core.model

// Carte du goût (web : data/taste.ts, #/gout) : genres aimés, genres évités et genres voisins à explorer. Pur : les genres
// de chaque titre sont fournis par le dépôt. Les libellés des genres sont dans core.i18n (DiscoveryText.genre).

/** Genre de la carte : clé stable, identifiants TMDB film et série (null si TMDB n'a pas ce genre). */
data class TasteGenre(val key: String, val movie: Int?, val tv: Int?)

/** Ce qu'un titre dit du goût : ses genres TMDB et un poids (positif : aimé, négatif : rejeté). */
data class TasteSignal(val genres: List<Int>, val weight: Double)

data class TasteEntry(val key: String, val score: Double, val share: Double)
data class TasteNeighbor(val key: String, val from: String)
data class TasteMap(val liked: List<TasteEntry>, val avoided: List<TasteEntry>, val nearby: List<TasteNeighbor>, val titles: Int)

object Taste {
    val GENRES = listOf(
        TasteGenre("action", 28, 10759), TasteGenre("adventure", 12, 10759), TasteGenre("animation", 16, 16),
        TasteGenre("comedy", 35, 35), TasteGenre("crime", 80, 80), TasteGenre("documentary", 99, 99),
        TasteGenre("drama", 18, 18), TasteGenre("family", 10751, 10751), TasteGenre("fantasy", 14, 10765),
        TasteGenre("history", 36, null), TasteGenre("horror", 27, null), TasteGenre("music", 10402, null),
        TasteGenre("mystery", 9648, 9648), TasteGenre("romance", 10749, null), TasteGenre("scifi", 878, 10765),
        TasteGenre("thriller", 53, null), TasteGenre("war", 10752, 10768), TasteGenre("western", 37, 37),
    )

    private val TV_SPLIT = mapOf(10759 to listOf("action", "adventure"), 10765 to listOf("scifi", "fantasy"), 10762 to listOf("family", "animation"))

    private val NEIGHBORS = mapOf(
        "action" to listOf("adventure", "thriller", "scifi", "war", "crime"),
        "adventure" to listOf("fantasy", "action", "family", "western", "history"),
        "animation" to listOf("family", "fantasy", "comedy", "adventure"),
        "comedy" to listOf("romance", "family", "animation", "drama"),
        "crime" to listOf("thriller", "mystery", "drama", "action"),
        "documentary" to listOf("history", "music", "war", "drama"),
        "drama" to listOf("romance", "history", "crime", "music", "war"),
        "family" to listOf("animation", "adventure", "comedy", "fantasy"),
        "fantasy" to listOf("adventure", "scifi", "animation", "horror"),
        "history" to listOf("war", "drama", "documentary", "western"),
        "horror" to listOf("thriller", "mystery", "fantasy", "scifi"),
        "music" to listOf("drama", "documentary", "romance", "comedy"),
        "mystery" to listOf("thriller", "crime", "horror", "scifi"),
        "romance" to listOf("comedy", "drama", "music"),
        "scifi" to listOf("fantasy", "action", "mystery", "thriller", "horror"),
        "thriller" to listOf("crime", "mystery", "horror", "action"),
        "war" to listOf("history", "drama", "action", "western"),
        "western" to listOf("adventure", "history", "war", "action"),
    )

    private const val MAX_LIKED = 7
    private const val MAX_NEARBY = 5

    fun genre(key: String): TasteGenre? = GENRES.firstOrNull { it.key == key }

    /** Clés de la carte pour des identifiants TMDB (films ou séries), sans doublon. */
    fun genreKeys(ids: List<Int>): List<String> {
        val out = LinkedHashSet<String>()
        for (id in ids) {
            val split = TV_SPLIT[id]
            if (split != null) out += split
            else (GENRES.firstOrNull { it.movie == id } ?: GENRES.firstOrNull { it.tv == id })?.let { out += it.key }
        }
        return out.toList()
    }

    /** Poids d'une note de 0,5 à 5 étoiles : 5 → 3, 4 → 2, 3 → 0,5, 2,5 → -0,5, 2 et moins → -2. */
    fun ratingWeight(rating: Double): Double = when {
        rating >= 5 -> 3.0
        rating >= 4.5 -> 2.5
        rating >= 4 -> 2.0
        rating >= 3.5 -> 1.0
        rating >= 3 -> 0.5
        rating >= 2.5 -> -0.5
        else -> -2.0
    }

    /** Chaque titre répartit son poids sur ses genres (÷ √n : un titre à 4 genres ne compte pas 4 fois plus). */
    fun compute(signals: List<TasteSignal>): TasteMap {
        val scores = LinkedHashMap<String, Double>()
        var titles = 0
        for (s in signals) {
            val keys = genreKeys(s.genres)
            if (keys.isEmpty() || s.weight == 0.0) continue
            titles++
            val part = s.weight / kotlin.math.sqrt(keys.size.toDouble())
            for (k in keys) scores[k] = (scores[k] ?: 0.0) + part
        }
        val entries = scores.map { (k, v) -> k to kotlin.math.round(v * 100) / 100 }
        val positive = entries.filter { it.second > 0 }.sortedWith(compareByDescending<Pair<String, Double>> { it.second }.thenBy { it.first })
        val total = positive.sumOf { it.second }
        val liked = positive.take(MAX_LIKED).map { TasteEntry(it.first, it.second, if (total > 0) it.second / total else 0.0) }
        val avoided = entries.filter { it.second < 0 }.sortedBy { it.second }.map { TasteEntry(it.first, it.second, 0.0) }
        return TasteMap(liked, avoided, neighbors(liked, avoided), titles)
    }

    /** Voisins « à explorer » : ni déjà aimés, ni évités ; pris dans l'ordre des goûts, un par genre et par tour. */
    private fun neighbors(liked: List<TasteEntry>, avoided: List<TasteEntry>): List<TasteNeighbor> {
        val taken = (liked + avoided).map { it.key }.toMutableSet()
        val nearby = mutableListOf<TasteNeighbor>()
        var round = 0
        while (nearby.size < MAX_NEARBY && round < 5) {
            for (e in liked) {
                val next = NEIGHBORS[e.key].orEmpty().firstOrNull { it !in taken } ?: continue
                taken += next
                nearby += TasteNeighbor(next, e.key)
                if (nearby.size >= MAX_NEARBY) break
            }
            round++
        }
        return nearby
    }
}
