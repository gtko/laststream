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

/** Portrait TMDB d'un membre du casting utilisé pour la reconnaissance locale. */
data class CastPortraitRef(
    val id: String,
    val name: String,
    val role: String,
    val photoUrl: String,
)

/** Correspondance locale d'un visage détecté avec un acteur du casting. */
data class FaceRecognitionMatch(
    val faceIndex: Int,
    val castId: String,
    val name: String,
    val role: String,
    val photoUrl: String,
    val likeness: Int,
)

/** Reconnaissance faciale locale sur l'appareil contre les portraits TMDB du casting. */
interface FaceRecognizer {
    suspend fun identify(
        frame: VideoFrame,
        faces: List<DetectedRegion>,
        cast: List<CastPortraitRef>,
    ): List<FaceRecognitionMatch>
}

expect fun createFaceRecognizer(): FaceRecognizer
