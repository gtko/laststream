package app.laststream.core.model

import kotlinx.serialization.Serializable

// Contrat de domaine partagé entre :core (qui le remplit depuis l'API) et :ui (qui l'affiche).
// Le fil « données » peut l'enrichir (champs optionnels avec valeur par défaut) sans casser l'interface.

@Serializable
enum class MediaType { Movie, Series }

/** Un titre tel qu'affiché dans une rangée ou une grille. `id` = identifiant TMDB en texte. */
@Serializable
data class TitleSummary(
    val id: String,
    val type: MediaType,
    val title: String,
    val year: Int? = null,
    val posterUrl: String? = null,
    val backdropUrl: String? = null,
    val logoUrl: String? = null,
    val overview: String? = null,
    val rating: Double? = null,
    /** Progression 0..1 si commencé (rangée « Reprendre »). */
    val progress: Float? = null,
    /** Pour une série reprise : saison/épisode à reprendre. */
    val resumeSeason: Int? = null,
    val resumeEpisode: Int? = null,
    /** Identifiant IMDb (tt…) quand il est déjà connu (fiche détaillée). */
    val imdbId: String? = null,
    /** Pour « Reprendre » : position de reprise en secondes. */
    val resumePositionSec: Double? = null,
    /** Genres et origine TMDB, quand la source du titre les donne (règles de langue, genres exclus de l'accueil). */
    val facts: TitleFacts? = null,
)

/** Genres et origine d'un titre (`ItemFacts` du web) : identifiants de genre TMDB, langue et pays d'origine. */
@Serializable
data class TitleFacts(val genreIds: List<Int> = emptyList(), val originalLanguage: String? = null, val originCountries: List<String> = emptyList()) {
    /** Un anime : Animation (16) d'origine japonaise, TMDB n'ayant pas de genre à part (data/anime.ts). */
    val isAnime: Boolean get() = ANIMATION in genreIds && (originalLanguage == "ja" || "JP" in originCountries)
    /** Animation ou programme jeunesse, hors animés. */
    val isCartoon: Boolean get() = !isAnime && (ANIMATION in genreIds || KIDS_TV in genreIds)
    val isDocumentary: Boolean get() = DOCUMENTARY in genreIds

    companion object {
        const val ANIMATION = 16
        const val DOCUMENTARY = 99
        const val KIDS_TV = 10762
    }
}

@Serializable
enum class RowStyle { Posters, Landscape, Continue, Top10, Hero }

@Serializable
data class HomeRow(
    val id: String,
    val title: String,
    val items: List<TitleSummary>,
    val style: RowStyle = RowStyle.Posters,
)

@Serializable
data class CastMember(val id: String, val name: String, val character: String? = null, val photoUrl: String? = null)

@Serializable
data class Episode(
    val season: Int,
    val number: Int,
    val title: String,
    val overview: String? = null,
    val stillUrl: String? = null,
    val runtimeMin: Int? = null,
    val airDate: String? = null,
    val progress: Float? = null,
    val watched: Boolean = false,
    /** Identifiant de flux Stremio de l'épisode (`tt…:saison:épisode`, numérotation du serveur). */
    val streamId: String? = null,
    /** Position de reprise en secondes, si l'épisode est commencé. */
    val positionSec: Double? = null,
    /** Épisode d'anime hors de l'histoire : `filler` ou `recap` (d'après MyAnimeList) ; null sinon. */
    val filler: String? = null,
)

@Serializable
data class Season(val number: Int, val name: String, val episodeCount: Int, val posterUrl: String? = null)

@Serializable
data class TrailerVideo(
    val key: String,
    val name: String = "",
    val type: String = "Trailer",
    val lang: String = "",
    val official: Boolean = false,
    val publishedAt: String = "",
)

/** Fournisseur de streaming affiché sur une fiche (« Disponible sur », « Location »…). */
@Serializable
data class WatchProviderBadge(val name: String, val logoUrl: String)

/** Offres de lecture par mode d'accès pour la région du profil (web : ui/providers.ts). */
@Serializable
data class WatchProvidersGroup(
    val link: String = "",
    val flatrate: List<WatchProviderBadge> = emptyList(),
    val free: List<WatchProviderBadge> = emptyList(),
    val rent: List<WatchProviderBadge> = emptyList(),
    val buy: List<WatchProviderBadge> = emptyList(),
)

@Serializable
data class TitleDetail(
    val summary: TitleSummary,
    val genres: List<String> = emptyList(),
    val runtimeMin: Int? = null,
    val tagline: String? = null,
    val cast: List<CastMember> = emptyList(),
    val seasons: List<Season> = emptyList(),
    val trailerYoutubeKey: String? = null,
    val trailers: List<TrailerVideo> = emptyList(),
    val certification: String? = null,
    val similar: List<TitleSummary> = emptyList(),
    val inMyList: Boolean = false,
    /** Réalisateurs (film) ou créateurs (série). */
    val directors: List<String> = emptyList(),
    /** Statut TMDB traduit (« En cours », « Terminée »…), vide si inconnu. */
    val status: String? = null,
    /** Date de sortie (film) ou de première diffusion (série), AAAA-MM-JJ. */
    val releaseDate: String? = null,
    /** Titre original du film ou de la série. */
    val originalTitle: String? = null,
    /** Identifiant TMDB de la saga/collection à laquelle appartient le film. */
    val collectionId: String? = null,
    /** Nom de la saga/collection. */
    val collectionName: String? = null,
    /** Films de la saga/collection triés par date de sortie croissante. */
    val collection: List<TitleSummary> = emptyList(),
    /** Disponibilités streaming / location / achat pour la région du profil. */
    val providers: WatchProvidersGroup? = null,
)

@Serializable
data class Profile(
    val id: String,
    val name: String,
    val avatarUrl: String? = null,
    /** Couleur d'avatar en #RRGGBB. */
    val color: String? = null,
    val kid: Boolean = false,
    /** Thème choisi par le profil (identifiant des thèmes de l'app web). */
    val themeId: String? = null,
    /** Valeur brute de l'avatar illustré (`dicebear:…`, `hero:…`, `col:…`), null sinon. `avatarUrl` n'est rempli que pour `col:`. */
    val avatar: String? = null,
    /** Profil protégé par un code PIN : il faut `AuthRepository.openProfile(id, pin)`. */
    val hasPin: Boolean = false,
    /** Profil principal du compte (gère sources, extensions et clés). */
    val isMain: Boolean = false,
    /** Âge maximal d'un profil enfant (10, 12, 16, 18), null pour un adulte. */
    val kidMaxAge: Int? = null,
)

/**
 * Compte connecté. `email` contient l'identifiant de connexion (nom d'utilisateur : le serveur ne connaît pas d'e-mail).
 * `locked` : session verrouillée sur un profil invité du foyer (pas de sélecteur de profils).
 */
@Serializable
data class Account(val id: String, val email: String?, val profiles: List<Profile>, val locked: Boolean = false)

/** Un flux lisible proposé par une source (extension Stremio, serveur de médias, débrideur…). */
@Serializable
data class StreamSource(
    val id: String,
    val label: String,
    val url: String,
    val origin: String,
    val quality: String? = null,
    val sizeBytes: Long? = null,
    val language: String? = null,
    val headers: Map<String, String> = emptyMap(),
    /** Nom de fichier de la release, quand l'extension le donne. */
    val filename: String? = null,
    /** Score de classement du serveur (plus haut = meilleur), 0 si inconnu. */
    val score: Double = 0.0,
    /** Le navigateur ne le lirait pas (HEVC, DTS…) : sans effet pour mpv, gardé pour information. */
    val notWebReady: Boolean = false,
)

/**
 * Ce qu'on demande à lire : un film, ou un épisode d'une série. `pauseAtSec` : fin d'une scène culte (scenes.ts), la
 * lecture se met en pause une fois arrivée là et Lecture continue le film.
 */
@Serializable
data class PlayRequest(
    val title: TitleSummary,
    val season: Int? = null,
    val episode: Int? = null,
    val startSec: Double = 0.0,
    val pauseAtSec: Double? = null,
)

/** Session de connexion par QR code (la TV affiche le QR, le téléphone valide). */
@Serializable
data class DeviceLogin(val code: String, val qrUrl: String, val expiresInSec: Int, val intervalSec: Int = 5)

/** Titre marqué vu (film, ou série dont au moins un épisode est vu). `lastWatchedAt` : date ISO du serveur, null si inconnue. */
@Serializable
data class WatchedEntry(val type: MediaType, val tmdbId: String, val lastWatchedAt: String? = null)

/** Type de suivi : un film, une série ou une personne (`movie`, `series`, `person` côté serveur). */
@Serializable
enum class FollowKind { Movie, Series, Person }

/** Un suivi du profil ; `title` est le nom affiché (titre ou personne). */
@Serializable
data class FollowedItem(val kind: FollowKind, val tmdbId: String, val title: String, val posterUrl: String? = null)

/** Épisode d'une série : saison et numéro. */
@Serializable
data class EpisodeRef(val season: Int, val episode: Int)
