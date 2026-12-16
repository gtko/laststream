package app.laststream.player

/** Visage repéré localement en coordonnées normalisées [0..1] (0° ou retourné à 180°). */
data class DetectedRegion(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val upsideDown: Boolean = false,
    val confidence: Float = 0f,
)

/** Détecteur de visages léger sur l'appareil (0 dépendance native lourde, 0° et 180°). */
interface FaceDetector {
    suspend fun detect(frame: VideoFrame): List<DetectedRegion>
}

expect fun createFaceDetector(): FaceDetector
