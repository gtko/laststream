package app.laststream.core.model

/**
 * Flux vidéo direct résolu pour une bande-annonce (MP4/HLS/DASH lisible par libmpv sans yt-dlp).
 * Quand YouTube renvoie des pistes adaptatives séparées, [audioUrl] porte la piste audio associée.
 */
data class TrailerStream(
    val videoUrl: String,
    val audioUrl: String? = null,
    val headers: Map<String, String> = emptyMap(),
    val durationSec: Double? = null,
)
