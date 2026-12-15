package app.laststream.core.model

import kotlinx.serialization.Serializable

// Rétrospective de l'année et récap mensuel (web : data/retro.ts, #/retro) : agrégations pures des lectures de l'année
// (une ligne par film ou épisode, temps regardé ; jamais les marquages manuels) et des fiches TMDB disponibles.

/** Une lecture de l'année : instant UTC, minutes regardées (0 : inconnue, estimée). */
@Serializable
data class YearPlay(
    val type: MediaType,
    val id: String,
    val season: Int = 0,
    val episode: Int = 0,
    val minutes: Int = 0,
    val finished: Boolean = false,
    val at: Long = 0,
) {
    val key: String get() = (if (type == MediaType.Series) "tv:" else "movie:") + id
}

enum class Persona { Night, Marathon, Series, Cinephile, Nostalgic, Explorer, Weekend, Loyal, Curious }

data class RetroTitle(val key: String, val type: MediaType, val name: String?, val posterUrl: String?, val minutes: Int, val count: Int)
data class RetroBinge(val key: String, val name: String?, val episodes: Int, val day: String)
data class RetroDay(val day: String, val minutes: Int, val titles: Int)

data class RetroResult(
    val year: Int,
    val month: Int?,
    val minutes: Int,
    val movies: Int,
    val episodes: Int,
    val series: Int,
    val days: Int,
    val months: List<Int>,
    val weekday: List<Int>,
    val dayparts: List<Int>,
    val topMovies: List<RetroTitle>,
    val topSeries: List<RetroTitle>,
    val genres: List<Pair<String, Int>>,
    val people: List<Pair<String, Int>>,
    val binge: RetroBinge?,
    val recordDay: RetroDay?,
    /** Lecture la plus tardive (minute du jour, avant 5 h) et son titre. */
    val lateNight: Pair<Int, String?>?,
    val decade: Int?,
    val persona: Persona,
    val personaGenre: String? = null,
) {
    val empty: Boolean get() = minutes <= 0
}

object Retro {
    private const val MOVIE_MIN_MINUTES = 10
    private const val DEFAULT_MOVIE_MIN = 110
    private const val DEFAULT_EPISODE_MIN = 45

    /** Année proposée : décembre montre l'année en cours, le reste de l'année la précédente, complète. */
    fun yearFor(today: CivilDate): Int = if (today.month == 12) today.year else today.year - 1

    /** Mois du récap proposé : le mois précédent (1..12). */
    fun recapMonthFor(today: CivilDate): Pair<Int, Int> = if (today.month == 1) today.year - 1 to 12 else today.year to today.month - 1

    /** Décembre et janvier : la rétrospective est mise en avant. */
    fun isSeason(today: CivilDate): Boolean = today.month == 12 || today.month == 1

    /** Lectures de l'année (et du mois) en heure locale, triées. */
    fun ofPeriod(plays: List<YearPlay>, year: Int, month: Int?, offsetMinutes: Int): List<YearPlay> = plays.filter { p ->
        val d = Civil.dateOf(p.at, offsetMinutes)
        d.year == year && (month == null || d.month == month)
    }.sortedBy { it.at }

    /** Films seulement ouverts (moins de 10 minutes au total, sauf lecture finie sans durée) : ignorés. */
    fun glancedMovies(plays: List<YearPlay>): Set<String> {
        val total = HashMap<String, Int>()
        val keep = HashSet<String>()
        for (p in plays.filter { it.type == MediaType.Movie }) {
            total[p.key] = (total[p.key] ?: 0) + p.minutes
            if (p.minutes <= 0 && p.finished) keep += p.key
        }
        return total.filter { (k, m) -> m < MOVIE_MIN_MINUTES && k !in keep }.keys
    }

    /** Minutes d'une lecture : temps regardé, sinon durée TMDB d'un titre fini, sinon une estimation. */
    fun playMinutes(p: YearPlay, meta: TitleMeta?): Int = when {
        p.minutes > 0 -> p.minutes
        !p.finished -> 0
        p.type == MediaType.Movie -> meta?.runtime?.takeIf { it > 0 } ?: DEFAULT_MOVIE_MIN
        else -> meta?.episodeRuntime?.takeIf { it > 0 } ?: DEFAULT_EPISODE_MIN
    }

    /** Agrège les lectures de la période. */
    fun compute(plays: List<YearPlay>, metas: Map<String, TitleMeta>, year: Int, month: Int?, offsetMinutes: Int = 0): RetroResult {
        val acc = RetroAccumulator(metas, offsetMinutes)
        val skipped = glancedMovies(plays)
        plays.filter { it.key !in skipped }.forEach(acc::add)
        return acc.result(year, month)
    }

    /** Profil cinéphile : la première règle remplie gagne. */
    fun persona(r: RetroResult, seriesMinutes: Int, distinctGenres: Int, genreShare: Double): Persona {
        val monthly = r.month != null
        val total = r.minutes.toDouble()
        return when {
            total <= 0 -> Persona.Curious
            r.dayparts[3] / total >= 0.3 -> Persona.Night
            (r.binge?.episodes ?: 0) >= 6 -> Persona.Marathon
            seriesMinutes / total >= 0.75 && r.series >= 2 -> Persona.Series
            (total - seriesMinutes) / total >= 0.6 && r.movies >= (if (monthly) 4 else 12) -> Persona.Cinephile
            r.decade != null && r.decade < 2000 -> Persona.Nostalgic
            distinctGenres >= (if (monthly) 6 else 10) -> Persona.Explorer
            (r.weekday[5] + r.weekday[6]) / total >= 0.5 -> Persona.Weekend
            genreShare >= 0.4 -> Persona.Loyal
            else -> Persona.Curious
        }
    }

    /** Indice du maximum, ou -1 si tout est à zéro. */
    fun best(values: List<Int>): Int = if (values.sum() > 0) values.indexOf(values.max()) else -1
}

private class RetroAccumulator(val metas: Map<String, TitleMeta>, val offset: Int) {
    var minutes = 0
    var seriesMinutes = 0
    var episodes = 0
    val months = IntArray(12)
    val weekday = IntArray(7)
    val dayparts = IntArray(4)
    val titles = LinkedHashMap<String, RetroTitle>()
    val genres = HashMap<String, Int>()
    val people = HashMap<String, Pair<String, Int>>()
    val days = HashMap<String, Pair<Int, MutableSet<String>>>()
    val binge = HashMap<String, MutableSet<Pair<Int, Int>>>()
    val decades = HashMap<Int, Int>()
    var late: Pair<Int, String>? = null

    fun add(p: YearPlay) {
        val meta = metas[p.key]
        val m = Retro.playMinutes(p, meta)
        if (m <= 0) return
        minutes += m
        if (p.type == MediaType.Series) seriesMinutes += m
        val d = Civil.dateOf(p.at, offset)
        val mod = Civil.minuteOfDay(p.at, offset)
        months[d.month - 1] += m
        weekday[d.weekday] += m
        dayparts[Stats.daypartOf(mod / 60)] += m
        val day = days.getOrPut(d.iso) { 0 to mutableSetOf() }
        days[d.iso] = (day.first + m) to day.second.apply { add(p.key) }
        addTitle(p, meta, m, d.iso)
        if (mod < 5 * 60 && (late == null || mod > late!!.first)) late = mod to p.key
        if (meta != null) addMeta(meta, m)
    }

    private fun addTitle(p: YearPlay, meta: TitleMeta?, m: Int, day: String) {
        val t = titles[p.key] ?: RetroTitle(p.key, p.type, meta?.name, meta?.posterUrl, 0, 0)
        val counted = p.finished && (p.type == MediaType.Movie || p.season > 0)
        titles[p.key] = t.copy(minutes = t.minutes + m, count = if (!counted) t.count else if (p.type == MediaType.Movie) 1 else t.count + 1)
        if (p.type == MediaType.Series && p.finished && p.season > 0) {
            episodes++
            binge.getOrPut(day + "|" + p.key) { mutableSetOf() } += p.season to p.episode
        }
    }

    private fun addMeta(meta: TitleMeta, m: Int) {
        meta.genres.forEach { genres[it] = (genres[it] ?: 0) + m }
        if (meta.year > 0) (meta.year / 10 * 10).let { decades[it] = (decades[it] ?: 0) + m }
        meta.people.filter { it.role == PersonRole.Cast }.forEach { pr ->
            val cur = people[pr.id]
            people[pr.id] = pr.name to ((cur?.second ?: 0) + m)
        }
    }

    fun result(year: Int, month: Int?): RetroResult {
        val byMinutes = compareByDescending<RetroTitle> { it.minutes }.thenByDescending { it.count }.thenBy { it.key }
        val all = titles.values.toList()
        val genreTotal = genres.values.sum()
        val topGenres = genres.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).take(5)
        val bestBinge = binge.entries.map { (k, eps) -> Triple(k.substringBefore('|'), k.substringAfter('|'), eps.size) }
            .sortedWith(compareByDescending<Triple<String, String, Int>> { it.third }.thenBy { it.first }).firstOrNull()
        val record = days.entries.sortedWith(compareByDescending<Map.Entry<String, Pair<Int, MutableSet<String>>>> { it.value.first }.thenBy { it.key }).firstOrNull()
        val base = RetroResult(
            year = year, month = month, minutes = minutes,
            movies = all.count { it.type == MediaType.Movie && it.count > 0 }, episodes = episodes,
            series = all.count { it.type == MediaType.Series }, days = days.size,
            months = months.toList(), weekday = weekday.toList(), dayparts = dayparts.toList(),
            topMovies = all.filter { it.type == MediaType.Movie }.sortedWith(byMinutes).take(5),
            topSeries = all.filter { it.type == MediaType.Series }.sortedWith(byMinutes).take(5),
            genres = topGenres.map { it.key to it.value },
            people = people.values.sortedWith(compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first }).take(5),
            binge = bestBinge?.let { (day, key, n) -> RetroBinge(key, titles[key]?.name, n, day) },
            recordDay = record?.let { RetroDay(it.key, it.value.first, it.value.second.size) },
            lateNight = late?.let { (mod, key) -> mod to titles[key]?.name },
            decade = decades.entries.sortedWith(compareByDescending<Map.Entry<Int, Int>> { it.value }.thenByDescending { it.key }).firstOrNull()?.key,
            persona = Persona.Curious,
        )
        val share = if (genreTotal > 0) (topGenres.firstOrNull()?.value ?: 0).toDouble() / genreTotal else 0.0
        val persona = Retro.persona(base, seriesMinutes, genres.size, share)
        return base.copy(persona = persona, personaGenre = if (persona == Persona.Loyal) topGenres.firstOrNull()?.key else null)
    }
}
