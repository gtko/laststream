package app.laststream.core.model

import kotlinx.serialization.Serializable

// Modèles des pages Découverte : personnalité, accueil éditorialisé (sélection IA, frise de la semaine), séances « à
// plusieurs » de « Choisir pour moi », notes du profil.

/** Liens externes d'une personnalité (IMDb, Instagram, X/Twitter). */
@Serializable
data class PersonExternalIds(
    val imdbId: String? = null,
    val instagramId: String? = null,
    val twitterId: String? = null,
)

/** Crédit unique d'une personnalité sur un titre (cast et/ou crew fusionnés, triable et filtrable). */
@Serializable
data class PersonCredit(
    val title: TitleSummary,
    val year: Int? = null,
    val date: String = "",
    val roles: List<String> = emptyList(),
    val character: String? = null,
    val popularity: Double = 0.0,
    val votes: Int = 0,
)

/** Fiche d'une personnalité (web : ui/person.ts) : en-tête, repères et rangées de sa filmographie. */
@Serializable
data class PersonPage(
    val id: String,
    val name: String,
    val photoUrl: String? = null,
    val biography: String? = null,
    val birthday: String? = null,
    val deathday: String? = null,
    val birthPlace: String? = null,
    /** Département TMDB principal (`Acting`, `Directing`, `Writing`…). */
    val department: String? = null,
    /** Genre TMDB : 1 femme, 2 homme, 0 inconnu (libellé « Actrice » / « Acteur »). */
    val gender: Int = 0,
    val movies: Int = 0,
    val series: Int = 0,
    val firstYear: Int? = null,
    val lastYear: Int? = null,
    val averageRating: Double? = null,
    val popular: List<TitleSummary> = emptyList(),
    val recent: List<TitleSummary> = emptyList(),
    val best: List<TitleSummary> = emptyList(),
    val directed: List<TitleSummary> = emptyList(),
    /** Fond du crédit le plus populaire ayant une image de fond (`w1280`). */
    val backdropUrl: String? = null,
    /** Réseaux et fiche IMDb de la personnalité. */
    val externalIds: PersonExternalIds = PersonExternalIds(),
    /** Portraits additionnels (`images.profiles`, jusqu'à 20 URLs `w500`). */
    val photos: List<String> = emptyList(),
    /** Filmographie complète unique cast+crew (hors talk-shows, journaux, self/archives), triable sur l'UI. */
    val filmography: List<PersonCredit> = emptyList(),
)

/** Collection de la semaine écrite par l'IA (lt/editorial), avec ses titres. */
@Serializable
data class EditorialRow(val id: String, val title: String, val pitch: String? = null, val items: List<TitleSummary> = emptyList())

/** Voie de la frise « Sorties de la semaine ». */
@Serializable
enum class WeekLane { Cinema, Digital, Series }

@Serializable
data class WeekRelease(val date: String, val lane: WeekLane, val title: TitleSummary)

/** Note d'un titre par le profil (0,5 à 5 étoiles). */
@Serializable
data class TitleRating(val type: MediaType, val id: String, val rating: Double)

/** Carte d'une séance partagée (web : `PickCard`) : clé `movie:603`, nom, chemins TMDB de l'affiche et du fond, année. */
@Serializable
data class PickCard(val k: String, val n: String, val p: String? = null, val b: String? = null, val y: String? = null)

@Serializable
data class PickMember(val id: String, val name: String, val avatarColor: String? = null, val voted: Int = 0)

@Serializable
data class PickSessionFilters(val media: String = "movie", val mood: String? = null, val length: String? = null)

/** Séance « à plusieurs » du foyer (routes `/user/profiles/:id/pick`). */
@Serializable
data class PickSession(
    val id: String,
    val createdBy: String,
    val filters: PickSessionFilters = PickSessionFilters(),
    val deck: List<PickCard> = emptyList(),
    val members: List<PickMember> = emptyList(),
    val joined: Boolean = false,
    val mine: Map<String, Int> = emptyMap(),
    val matches: List<String> = emptyList(),
    val near: List<String> = emptyList(),
)

@Serializable
data class PickReply(val session: PickSession? = null)

object Week {
    /** Lundi de la semaine d'une date. */
    fun mondayOf(d: CivilDate): CivilDate = d.plusDays(-d.weekday)

    /** Sorties par jour du lundi au dimanche (jours vides compris), une sortie par voie et par titre. */
    fun byDay(monday: CivilDate, events: List<WeekRelease>): List<Pair<CivilDate, List<WeekRelease>>> {
        val unique = events.distinctBy { it.lane to it.title.id }
        return (0..6).map { i -> monday.plusDays(i).let { day -> day to unique.filter { it.date == day.iso } } }
    }

    /** Filtres d'une séance → filtres du swipe. */
    fun filtersOf(f: PickSessionFilters): PickFilters =
        PickFilters(if (f.media == "tv") MediaType.Series else MediaType.Movie, f.mood, f.length)
}
