package app.laststream.ui.screens.insights

import app.laststream.core.model.MediaType
import app.laststream.core.model.Retro
import app.laststream.core.model.RetroResult
import app.laststream.core.model.Stats
import app.laststream.core.model.StatsResult
import app.laststream.core.model.Taste
import app.laststream.core.model.TasteMap
import app.laststream.core.model.TasteSignal
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.DiscoveryRepository
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

/** Fiches (durée, genres, personnes) de titres « type:id », en parallèle ; les fiches en échec sont ignorées. */
suspend fun metasOf(repo: DiscoveryRepository, keys: Collection<String>): Map<String, TitleMeta> = coroutineScope {
    keys.distinct().map { key ->
        async {
            val type = if (key.startsWith("tv:")) MediaType.Series else MediaType.Movie
            runCatching { repo.titleMeta(type, key.substringAfter(':')) }.getOrNull()
        }
    }.awaitAll().filterNotNull().associateBy { it.key }
}

/** Statistiques du profil : historique « vu », fiches des titres les plus regardés, puis calcul (web : stats.ts). */
suspend fun loadStats(repo: DiscoveryRepository, nowMs: Long, offsetMinutes: Int): StatsResult {
    val all = repo.watchedTitles()
    val metas = metasOf(repo, Stats.detailTargets(all).map { it.key })
    return Stats.compute(all, metas, nowMs, offsetMinutes)
}

/** Rétrospective d'une année (ou d'un mois) : lectures de l'année, fiches des titres lus, calcul (web : retro.ts). */
suspend fun loadRetro(repo: DiscoveryRepository, year: Int, month: Int?, offsetMinutes: Int): RetroResult {
    val plays = Retro.ofPeriod(repo.yearPlays(year), year, month, offsetMinutes)
    val metas = metasOf(repo, plays.map { it.key }.distinct().take(RETRO_DETAIL_LIMIT))
    return Retro.compute(plays, metas, year, month, offsetMinutes)
}

private const val RETRO_DETAIL_LIMIT = 80
private const val TASTE_DETAIL_LIMIT = 60
private const val WATCHED_WEIGHT = 1.0
private const val LIST_WEIGHT = 0.5

/** Signaux de goût : titres notés (poids de la note), vus, puis ajoutés à la liste ; un titre ne compte qu'une fois. */
fun tasteSignals(rated: Map<String, Double>, watched: List<String>, listed: List<String>, metas: Map<String, TitleMeta>): List<TasteSignal> {
    val done = HashSet<String>()
    val out = ArrayList<TasteSignal>()
    fun add(key: String, weight: Double) {
        val m = metas[key] ?: return
        if (!done.add(key) || m.genreIds.isEmpty()) return
        out += TasteSignal(m.genreIds, weight)
    }
    rated.forEach { (k, r) -> add(k, Taste.ratingWeight(r)) }
    watched.forEach { add(it, WATCHED_WEIGHT) }
    listed.forEach { add(it, LIST_WEIGHT) }
    return out
}

/** Clé « type:id » d'un titre. */
fun keyOf(type: MediaType, id: String): String = (if (type == MediaType.Series) "tv:" else "movie:") + id

/** Carte du goût (web : taste.ts) : notes, titres vus et Ma liste ramenés à leurs genres. */
suspend fun loadTaste(repo: DiscoveryRepository, myList: List<TitleSummary>): TasteMap {
    val rated = repo.ratings().associate { keyOf(it.type, it.id) to it.rating }
    val watched = repo.watchedTitles().sortedByDescending { it.lastWatchedAt }.map { it.key }
    val listed = myList.map { keyOf(it.type, it.id) }
    val keys = (rated.keys + watched + listed).distinct().take(TASTE_DETAIL_LIMIT)
    return Taste.compute(tasteSignals(rated, watched, listed, metasOf(repo, keys)))
}
