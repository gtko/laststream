package app.laststream.core.model

import kotlinx.serialization.Serializable

// Lecteur complet : repères de saut (intro, récap, générique) et sous-titres externes. Contrat partagé entre :core (qui le
// remplit depuis lastAddon et OpenSubtitles) et :ui (qui l'affiche).

/** Type d'un segment à sauter (apps/web/src/player/skip.ts). */
@Serializable
enum class SkipKind { Intro, Recap, Credits, PostCredits, Preview }

/** Segment à sauter, en secondes. */
@Serializable
data class SkipSegment(
    val kind: SkipKind,
    val startSec: Double,
    val endSec: Double,
    /** Déduit d'une autre saison, pas confirmé pour cet épisode : le bouton demande confirmation (« Passer l'intro ? »). */
    val inferred: Boolean = false,
    /** Confiance de la source (0 à 1), si elle la donne. */
    val confidence: Double? = null,
    /** Posé à la main sur cet appareil (outil « Marquer ») : prime sur tout le reste. */
    val own: Boolean = false,
)

/** Repères d'un épisode ; `analyzing` : lastAddon analyse encore l'épisode (relire plus tard). */
@Serializable
data class SkipInfo(val segments: List<SkipSegment> = emptyList(), val analyzing: Boolean = false)

/** Sous-titre externe (OpenSubtitles par l'extension Stremio gratuite), lu directement par le lecteur. */
@Serializable
data class SubtitleFile(
    val id: String,
    val url: String,
    /** Code de langue ISO 639-1 (`fr`, `en`), vide si inconnu. */
    val language: String,
    val label: String,
    /** Nom de la release du sous-titre, pour le rapprocher du fichier vidéo. */
    val release: String = "",
    /** Trouvé par l'empreinte du fichier vidéo : synchronisé d'office. */
    val hashMatch: Boolean = false,
    val source: String = "",
)
