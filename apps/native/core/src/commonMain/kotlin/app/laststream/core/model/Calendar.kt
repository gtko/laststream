package app.laststream.core.model

import kotlinx.serialization.Serializable

// Calendrier des suivis (web : data/calendar.ts, #/calendar) : grille du mois, sorties regroupées par jour, sélection.

/** Type d'une sortie : épisode d'une série suivie, film suivi, titre d'une personne suivie. */
@Serializable
enum class CalKind { Episode, Movie, Person }

/** Libellé d'une sortie de film (types TMDB : 1-3 salles, 4 numérique, 5 physique, 6 télévision). */
@Serializable
enum class ReleaseKind { Cinema, Streaming, Physical, Tv }

/** Une sortie du calendrier. [label] : « S2 É5 » pour un épisode, nom de la personne suivie pour [CalKind.Person]. */
@Serializable
data class CalEvent(
    val date: String,
    val kind: CalKind,
    val title: TitleSummary,
    val label: String = "",
    val release: ReleaseKind? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val episodeTitle: String? = null,
)

/** Une case de la grille du mois. */
data class GridDay(val date: CivilDate, val inMonth: Boolean)

object Calendar {
    /** Grille du mois (semaines du lundi au dimanche), [month] de 1 à 12. */
    fun monthGrid(year: Int, month: Int): List<List<GridDay>> {
        val first = CivilDate(year, month, 1)
        val lead = first.weekday
        val start = first.plusDays(-lead)
        val days = (lead + Civil.monthLength(year, month) + 6) / 7 * 7
        return (0 until days).map { i -> start.plusDays(i).let { GridDay(it, it.month == month) } }.chunked(7)
    }

    fun episodeLabel(season: Int, episode: Int): String = "S$season É$episode"

    fun releaseKind(type: Int): ReleaseKind = when (type) {
        1, 2, 3 -> ReleaseKind.Cinema
        4 -> ReleaseKind.Streaming
        5 -> ReleaseKind.Physical
        else -> ReleaseKind.Tv
    }

    /** Sorties d'un film dans le pays : la plus proche par libellé ; à défaut, la date de sortie générale au cinéma. */
    fun movieReleases(dates: List<Pair<Int, String>>, fallback: String?): List<Pair<String, ReleaseKind>> {
        val best = LinkedHashMap<ReleaseKind, String>()
        for ((type, raw) in dates) {
            val date = raw.take(10).takeIf { it.length == 10 } ?: continue
            val k = releaseKind(type)
            if (best[k]?.let { date < it } != false) best[k] = date
        }
        if (best.isEmpty() && fallback != null && fallback.length >= 10) return listOf(fallback.take(10) to ReleaseKind.Cinema)
        return best.map { (k, d) -> d to k }.sortedBy { it.first }
    }

    /** Sorties par jour, triées (date puis titre). */
    fun groupByDate(events: List<CalEvent>): Map<String, List<CalEvent>> =
        events.sortedWith(compareBy<CalEvent> { it.date }.thenBy { it.title.title }).groupBy { it.date }

    /** Épisodes d'un même titre le même jour : une seule sortie « S2 É5–É7 ». */
    fun mergeEpisodes(events: List<CalEvent>): List<CalEvent> {
        val out = mutableListOf<CalEvent>()
        val idx = HashMap<String, Int>()
        for (e in events) {
            if (e.kind != CalKind.Episode) { out += e; continue }
            val k = e.date + "|" + e.title.id
            val at = idx[k]
            if (at == null) { idx[k] = out.size; out += e; continue }
            val cur = out[at]
            val firstEp = Regex("""É(\d+)""").find(cur.label)?.groupValues?.get(1).orEmpty()
            out[at] = cur.copy(label = cur.label.replace(Regex(""" É\d+(?:–É\d+)?$"""), "") + " É" + firstEp + "–É" + (e.episode ?: 0))
        }
        return out
    }

    /** Jour sélectionné à l'arrivée sur un mois : aujourd'hui s'il en fait partie, sinon la première sortie, sinon le 1er. */
    fun selectedDate(year: Int, month: Int, events: List<CalEvent>, today: CivilDate): CivilDate {
        if (today.year == year && today.month == month) return today
        return events.mapNotNull { CivilDate.parse(it.date) }.filter { it.year == year && it.month == month }.minOrNull() ?: CivilDate(year, month, 1)
    }

    /** Déplacement de la sélection (±1 jour, ±7 jours), sans quitter le mois. */
    fun move(sel: CivilDate, delta: Int): CivilDate {
        val t = sel.plusDays(delta)
        return if (t.year != sel.year || t.month != sel.month) sel else t
    }

    /** Mois suivant (+1) ou précédent (-1). */
    fun shiftMonth(year: Int, month: Int, by: Int): Pair<Int, Int> {
        val total = year * 12 + month - 1 + by
        return total.floorDiv(12) to total.mod(12) + 1
    }
}
