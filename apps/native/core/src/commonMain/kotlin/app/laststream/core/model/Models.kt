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
)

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
)

@Serializable
data class Season(val number: Int, val name: String, val episodeCount: Int, val posterUrl: String? = null)

@Serializable
data class TitleDetail(
    val summary: TitleSummary,
    val genres: List<String> = emptyList(),
    val runtimeMin: Int? = null,
    val tagline: String? = null,
    val cast: List<CastMember> = emptyList(),
    val seasons: List<Season> = emptyList(),
    val trailerYoutubeKey: String? = null,
    val certification: String? = null,
    val similar: List<TitleSummary> = emptyList(),
    val inMyList: Boolean = false,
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
)

@Serializable
data class Account(val id: String, val email: String?, val profiles: List<Profile>)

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
)

/** Ce qu'on demande à lire : un film, ou un épisode d'une série. */
@Serializable
data class PlayRequest(val title: TitleSummary, val season: Int? = null, val episode: Int? = null, val startSec: Double = 0.0)

/** Session de connexion par QR code (la TV affiche le QR, le téléphone valide). */
@Serializable
data class DeviceLogin(val code: String, val qrUrl: String, val expiresInSec: Int)
