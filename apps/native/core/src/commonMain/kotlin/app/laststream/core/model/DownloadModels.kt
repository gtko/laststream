package app.laststream.core.model

import kotlinx.serialization.Serializable

// Téléchargements hors ligne façon Steam (apps/web/src/downloads/types.ts) : file réordonnable, pause et reprise,
// lecture hors ligne par le lecteur natif. Aucun lien n'est jamais enregistré (un lien d'extension porte souvent la clé
// du débrideur) : seuls des indices pour retrouver le flux au moment de télécharger.

/** États d'un téléchargement. `Done` est terminal. */
@Serializable
enum class DownloadState { Pending, Running, Paused, Done, Error }

/** Raisons d'échec (downloads/types.ts `DownloadErrorCode`), traduites par la présentation, jamais avec une URL. */
@Serializable
enum class DownloadErrorCode { LinkExpired, ResolveFailed, Content, Network, RangeMismatch, QuotaExceeded, StoreFull, StoreFailed, Cancelled }

/** Indices pour retrouver le flux parmi ceux que renvoie le titre à nouveau (downloads/types.ts `DownloadRef.match`). */
@Serializable
data class DownloadMatch(
    val filename: String? = null,
    val sizeBytes: Long? = null,
    val origin: String? = null,
    val quality: String? = null,
    val language: String? = null,
)

/** Un téléchargement. [id] : `type:id`, plus `:S:E` pour un épisode. */
@Serializable
data class DownloadItem(
    val id: String,
    val title: TitleSummary,
    val season: Int? = null,
    val episode: Int? = null,
    val state: DownloadState = DownloadState.Pending,
    val bytesDone: Long = 0,
    val bytesTotal: Long? = null,
    val estimatedSize: Long? = null,
    val filename: String? = null,
    val error: DownloadErrorCode? = null,
    val attempts: Int = 0,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val startedAt: Long? = null,
    /** Place dans la file choisie par l'utilisateur ; à défaut, [createdAt] fait foi. */
    val order: Int? = null,
    val match: DownloadMatch = DownloadMatch(),
)

/** Action sur un téléchargement. */
sealed interface DownloadAction {
    data object Pause : DownloadAction
    data object Resume : DownloadAction
    data object Remove : DownloadAction
    /** Un cran plus tôt (-1) ou plus tard (+1) dans la file. */
    data class Move(val by: Int) : DownloadAction
    data object Top : DownloadAction
}

/** Espace des téléchargements : octets occupés, espace libre de l'appareil s'il est connu, limite choisie. */
@Serializable
data class StorageSpace(val used: Long, val available: Long? = null, val limit: Long? = null)
