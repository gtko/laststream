package app.laststream.core.model

import kotlinx.serialization.Serializable

// « Ce soir ? » / « Choisir pour moi » (web : data/pick.ts, ui/pickTonight.ts) : humeurs et durées traduites en requête
// TMDB discover, durée déduite de l'heure, moteur du duel. Pur : l'heure et la date du jour sont passées en paramètre.

/** Humeur : genres TMDB voulus (« | » = l'un ou l'autre) et exclus, pour les films et pour les séries. */
data class PickMood(val id: String, val movieWith: String?, val movieWithout: String?, val tvWith: String?, val tvWithout: String?) {
    fun with(media: MediaType) = if (media == MediaType.Series) tvWith else movieWith
    fun without(media: MediaType) = if (media == MediaType.Series) tvWithout else movieWithout
}

/** Durée : bornes de `with_runtime` (minutes) ; pour une série, la durée d'un épisode. */
data class PickLength(val id: String, val movieGte: Int?, val movieLte: Int?, val tvGte: Int?, val tvLte: Int?) {
    fun gte(media: MediaType) = if (media == MediaType.Series) tvGte else movieGte
    fun lte(media: MediaType) = if (media == MediaType.Series) tvLte else movieLte
}

/** Sélection en cours : type, humeur et durée (null : « Surprends-moi », « Selon l'heure »). */
@Serializable
data class PickFilters(val media: MediaType = MediaType.Movie, val mood: String? = null, val length: String? = null)

/** Titre de la pile : le résumé affiché et ses genres TMDB (affinité du duel). */
@Serializable
data class PickTitle(val title: TitleSummary, val genreIds: List<Int> = emptyList()) {
    /** « movie:603 » / « tv:1399 » (clé des séances partagées du web). */
    val key: String get() = (if (title.type == MediaType.Series) "tv:" else "movie:") + title.id
}

/** Fiche réduite du titre proposé : durée (minutes, d'un épisode pour une série) et deux genres. */
@Serializable
data class PickDetail(val minutes: Int = 0, val genres: List<String> = emptyList())

/** Phrase sous les filtres quand la durée vient de l'heure (`tonightNote`). */
enum class TonightNote { None, Under2h, Under90, Short }

object Pick {
    val MOODS = listOf(
        PickMood("leger", "35|10751|16", "27,53,10752,80", "35|10751|16", "80,9648,10768"),
        PickMood("frissons", "27|53", "10751,16", "9648|80", "10751,16,35"),
        PickMood("pleurer", "18", "27,53,28,35,878", "18", "35,10759,10765,80"),
        PickMood("famille", "10751|16", "27,53,80", "10751|10762|16", "80"),
        PickMood("adrenaline", "28|12", "27,10751", "10759", null),
        PickMood("evasion", "14|878", null, "10765", null),
        PickMood("enigme", "9648|80", null, "9648|80", null),
    )

    val LENGTHS = listOf(
        PickLength("court", 60, 90, null, 30),
        PickLength("moyen", 60, 120, null, 60),
        PickLength("long", 140, null, 50, null),
    )

    fun mood(id: String?): PickMood? = MOODS.firstOrNull { it.id == id }
    fun length(id: String?): PickLength? = LENGTHS.firstOrNull { it.id == id }

    /**
     * Durée choisie d'après l'heure locale quand on n'en a pas imposé : le soir, un film doit finir vers minuit. Entre
     * 18 h et minuit : court s'il reste moins de 1 h 50, moyen s'il reste moins de 2 h 20 ; avant 5 h : court. Le reste
     * de la journée et pour une série : aucune contrainte (null).
     */
    fun autoLength(media: MediaType, minuteOfDay: Int): String? {
        if (media == MediaType.Series) return null
        val h = minuteOfDay / 60
        if (h < 5) return "court"
        if (h < 18) return null
        val left = 24 * 60 - minuteOfDay
        return if (left < 110) "court" else if (left < 140) "moyen" else null
    }

    /** Filtres effectivement appliqués : la durée choisie, sinon celle de l'heure. */
    fun effective(f: PickFilters, minuteOfDay: Int): PickFilters =
        if (f.length != null) f else f.copy(length = autoLength(f.media, minuteOfDay))

    /** Quelle phrase dire sous les filtres (« Il est 22:10 : un film de moins de 2 h… »). */
    fun note(f: PickFilters, minuteOfDay: Int): TonightNote {
        val auto = if (f.length != null) null else autoLength(f.media, minuteOfDay)
        val left = 24 * 60 - minuteOfDay
        return when {
            auto == null -> TonightNote.None
            auto == "moyen" -> TonightNote.Under2h
            minuteOfDay >= 18 * 60 && left >= 95 -> TonightNote.Under90
            else -> TonightNote.Short
        }
    }

    /**
     * Paramètres TMDB discover d'une sélection : titres connus et bien notés, déjà sortis (un film depuis au moins 45 jours),
     * triés par popularité. [today] : date locale du jour.
     */
    fun discoverParams(f: PickFilters, page: Int, today: CivilDate): Map<String, String> = buildMap {
        val tv = f.media == MediaType.Series
        put("sort_by", "popularity.desc")
        put("include_adult", "false")
        put("page", page.toString())
        put("vote_count.gte", if (tv) "80" else "150")
        put("vote_average.gte", "6.2")
        mood(f.mood)?.let { m ->
            m.with(f.media)?.let { put("with_genres", it) }
            m.without(f.media)?.let { put("without_genres", it) }
        }
        length(f.length)?.let { l ->
            l.gte(f.media)?.let { put("with_runtime.gte", it.toString()) }
            l.lte(f.media)?.let { put("with_runtime.lte", it.toString()) }
        }
        put(if (tv) "first_air_date.lte" else "primary_release_date.lte", today.plusDays(if (tv) 0 else -45).iso)
    }

    /** « 1 h 05 » / « 45 min ». */
    fun duration(min: Int): String = if (min >= 60) "${min / 60} h ${(min % 60).toString().padStart(2, '0')}" else "$min min"

    /** Heure locale « 22:40 » d'une minute du jour (modulo 24 h). */
    fun clock(minuteOfDay: Int): String {
        val m = minuteOfDay.mod(24 * 60)
        return "${(m / 60).toString().padStart(2, '0')}:${(m % 60).toString().padStart(2, '0')}"
    }
}
