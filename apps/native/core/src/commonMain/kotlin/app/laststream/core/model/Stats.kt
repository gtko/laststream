package app.laststream.core.model

import kotlinx.serialization.Serializable

// Statistiques du profil (web : data/stats.ts, page #/stats) : agrégations pures de l'historique « vu » et des fiches TMDB
// d'un sous-ensemble de titres ; les autres comptent avec une durée estimée (médiane des titres détaillés).

/** Une ligne de l'historique « vu » : `watched` = 1 pour un film, épisodes vus pour une série. */
@Serializable
data class WatchedTitle(val type: MediaType, val id: String, val watched: Int, val lastWatchedAt: Long = 0) {
    val key: String get() = (if (type == MediaType.Series) "tv:" else "movie:") + id
}

enum class PersonRole { Cast, Director, Creator }

@Serializable
data class PersonRef(val id: String, val name: String, val role: PersonRole)

/** Données TMDB d'un titre utiles aux statistiques (0 si inconnu). */
@Serializable
data class TitleMeta(
    val key: String,
    val name: String,
    val year: Int = 0,
    val runtime: Int = 0,
    val episodeRuntime: Int = 0,
    val episodes: Int = 0,
    val genres: List<String> = emptyList(),
    val genreIds: List<Int> = emptyList(),
    val people: List<PersonRef> = emptyList(),
    val posterUrl: String? = null,
)

data class StatsTotals(
    val minutes: Int, val estimatedMinutes: Int, val movies: Int, val episodes: Int,
    val seriesDone: Int, val seriesOngoing: Int, val titles: Int, val detailed: Int,
)

data class PersonStat(val id: String, val name: String, val role: PersonRole, val titles: Int, val minutes: Int)
data class MonthStat(val key: String, val month: Int, val minutes: Int)
data class Streak(val current: Int, val best: Int)

data class StatsResult(
    val empty: Boolean,
    val totals: StatsTotals,
    val months: List<MonthStat>,
    /** Minutes par jour de la semaine, lundi en premier. */
    val weekday: List<Int>,
    /** Minutes par tranche de journée : matin, après-midi, soirée, nuit. */
    val dayparts: List<Int>,
    val streak: Streak,
    val genres: List<Pair<String, Int>>,
    val decades: List<Pair<Int, Int>>,
    val people: List<PersonStat>,
    val topSeries: String?,
)

object Stats {
    const val DETAIL_LIMIT = 50
    private const val DEFAULT_MOVIE_MIN = 110
    private const val DEFAULT_EPISODE_MIN = 45

    /** Titres à détailler : les plus récents et les plus vus, en alternance, sans doublon, au plus [limit]. */
    fun detailTargets(titles: List<WatchedTitle>, limit: Int = DETAIL_LIMIT): List<WatchedTitle> {
        val byRecent = titles.sortedWith(compareByDescending<WatchedTitle> { it.lastWatchedAt }.thenByDescending { it.watched }.thenBy { it.key })
        val byCount = titles.sortedWith(compareByDescending<WatchedTitle> { it.watched }.thenByDescending { it.lastWatchedAt }.thenBy { it.key })
        val out = LinkedHashMap<String, WatchedTitle>()
        for (i in titles.indices) {
            for (t in listOf(byRecent[i], byCount[i])) if (out.size < limit) out.getOrPut(t.key) { t }
        }
        return out.values.toList()
    }

    /** Médiane des valeurs positives, ou [fallback]. */
    fun median(values: List<Int>, fallback: Int): Int {
        val v = values.filter { it > 0 }.sorted()
        if (v.isEmpty()) return fallback
        val mid = v.size / 2
        return if (v.size % 2 == 1) v[mid] else kotlin.math.round((v[mid - 1] + v[mid]) / 2.0).toInt()
    }

    /** Tranche de la journée d'une heure locale : 0 matin, 1 après-midi, 2 soirée, 3 nuit. */
    fun daypartOf(hour: Int): Int = when (hour) {
        in 5..11 -> 0
        in 12..17 -> 1
        in 18..22 -> 2
        else -> 3
    }

    /** Jours consécutifs avec une lecture : la série en cours (finie aujourd'hui ou hier) et la plus longue. */
    fun streaks(days: Collection<Long>, today: Long): Streak {
        val sorted = days.toSortedSet()
        var best = 0
        var run = 0
        var prev = Long.MIN_VALUE
        for (d in sorted) {
            run = if (prev != Long.MIN_VALUE && d == prev + 1) run + 1 else 1
            best = maxOf(best, run)
            prev = d
        }
        val start = if (today in sorted) today else if (today - 1 in sorted) today - 1 else null
        var current = 0
        if (start != null) { var d: Long = start; while (d in sorted) { current++; d-- } }
        return Streak(current, best)
    }

    /** Les [count] derniers mois, du plus ancien au plus récent (clé « AAAA-MM », mois 0..11). */
    fun lastMonths(today: CivilDate, count: Int = 12): List<Pair<String, Int>> = (count - 1 downTo 0).map { i ->
        val total = today.year * 12 + (today.month - 1) - i
        val y = total.floorDiv(12)
        val m = total.mod(12)
        "$y-${(m + 1).toString().padStart(2, '0')}" to m
    }

    /** Minutes d'un titre : durée TMDB si connue, sinon l'estimation (second élément : estimée). */
    fun minutesOf(t: WatchedTitle, meta: TitleMeta?, movieMin: Int, episodeMin: Int): Pair<Int, Boolean> =
        if (t.type == MediaType.Movie) {
            if (meta != null && meta.runtime > 0) meta.runtime to false else movieMin to true
        } else {
            if (meta != null && meta.episodeRuntime > 0) t.watched * meta.episodeRuntime to false else t.watched * episodeMin to true
        }

    /** Agrège l'historique et les fiches disponibles. [offsetMinutes] : décalage du fuseau local. */
    fun compute(all: List<WatchedTitle>, metas: Map<String, TitleMeta>, nowMs: Long, offsetMinutes: Int = 0): StatsResult {
        val titles = all.filter { it.watched > 0 }
        val movieMin = median(titles.filter { it.type == MediaType.Movie }.mapNotNull { metas[it.key]?.runtime }, DEFAULT_MOVIE_MIN)
        val episodeMin = median(titles.filter { it.type == MediaType.Series }.mapNotNull { metas[it.key]?.episodeRuntime }, DEFAULT_EPISODE_MIN)
        val acc = StatsAccumulator(metas, movieMin, episodeMin, offsetMinutes)
        titles.forEach(acc::add)
        val today = Civil.dateOf(nowMs, offsetMinutes)
        return StatsResult(
            empty = titles.isEmpty(),
            totals = acc.totals(titles.size),
            months = lastMonths(today).map { (k, m) -> MonthStat(k, m, acc.monthMinutes[k] ?: 0) },
            weekday = acc.weekday.toList(),
            dayparts = acc.dayparts.toList(),
            streak = streaks(titles.filter { it.lastWatchedAt > 0 }.map { Civil.dateOf(it.lastWatchedAt, offsetMinutes).epochDay }, today.epochDay),
            genres = acc.genres.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).take(8).map { it.key to it.value },
            decades = acc.decades(),
            people = acc.people.values.sortedWith(compareByDescending<PersonStat> { it.minutes }.thenByDescending { it.titles }.thenBy { it.name }).take(10),
            topSeries = acc.topSeries,
        )
    }
}

/** Accumulateur de [Stats.compute] (une passe sur l'historique). */
private class StatsAccumulator(val metas: Map<String, TitleMeta>, val movieMin: Int, val episodeMin: Int, val offset: Int) {
    var minutes = 0
    var estimated = 0
    var movies = 0
    var episodes = 0
    var done = 0
    var ongoing = 0
    var detailed = 0
    val monthMinutes = HashMap<String, Int>()
    val weekday = IntArray(7)
    val dayparts = IntArray(4)
    val genres = HashMap<String, Int>()
    val decadeCount = HashMap<Int, Int>()
    val people = LinkedHashMap<String, PersonStat>()
    var topSeries: String? = null
    private var topWatched = -1

    fun add(t: WatchedTitle) {
        val meta = metas[t.key]
        if (meta != null) detailed++
        val (min, est) = Stats.minutesOf(t, meta, movieMin, episodeMin)
        minutes += min
        if (est) estimated += min
        if (t.type == MediaType.Movie) movies++ else series(t, meta)
        if (t.lastWatchedAt > 0) dated(t.lastWatchedAt, min)
        if (meta == null) return
        if (meta.year > 0) decadeCount.inc(meta.year / 10 * 10)
        meta.genres.forEach { genres.inc(it) }
        for (p in meta.people) {
            val cur = people[p.id]
            people[p.id] = PersonStat(p.id, p.name, if (cur != null && cur.role != PersonRole.Cast) cur.role else p.role, (cur?.titles ?: 0) + 1, (cur?.minutes ?: 0) + min)
        }
    }

    private fun series(t: WatchedTitle, meta: TitleMeta?) {
        episodes += t.watched
        if (meta != null && meta.episodes > 0 && t.watched >= meta.episodes) done++ else ongoing++
        if (meta != null && t.watched > topWatched) { topWatched = t.watched; topSeries = meta.name }
    }

    private fun dated(at: Long, min: Int) {
        val day = Civil.dateOf(at, offset)
        val key = day.iso.take(7)
        monthMinutes[key] = (monthMinutes[key] ?: 0) + min
        weekday[day.weekday] += min
        dayparts[Stats.daypartOf(Civil.minuteOfDay(at, offset) / 60)] += min
    }

    fun totals(count: Int) = StatsTotals(minutes, estimated, movies, episodes, done, ongoing, count, detailed)

    fun decades(): List<Pair<Int, Int>> {
        if (decadeCount.isEmpty()) return emptyList()
        return (decadeCount.keys.min()..decadeCount.keys.max() step 10).map { it to (decadeCount[it] ?: 0) }
    }
}

private fun <K> MutableMap<K, Int>.inc(k: K, by: Int = 1) {
    this[k] = (this[k] ?: 0) + by
}
