package app.laststream.core.model

import kotlinx.serialization.Serializable

/** Cadre normalisé [0..1] d'un visage dans l'image en pause. */
@Serializable
data class FaceBox(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
)

/** Visage repéré localement sur l'image en pause (0° ou retourné à 180°). */
@Serializable
data class DetectedFace(
    val box: FaceBox,
    val upsideDown: Boolean = false,
    val confidence: Float = 0f,
)

/** Ligne du casting envoyée à `/lt/who-ai`. */
@Serializable
data class WhoCastLine(
    val id: Int,
    val name: String,
    val role: String = "",
)

/** Visage vu localement envoyé à `/lt/who-ai`. */
@Serializable
data class WhoLocalFace(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val name: String = "",
    val pct: Int = 0,
)

/** Requête `POST /{config}/lt/who-ai` (contrat `services/core/src/lt/who-ai.ts`). */
@Serializable
data class WhoAiRequest(
    val image: String,
    val tmdbId: String,
    val type: MediaType,
    val season: Int? = null,
    val episode: Int? = null,
    val time: Double,
    val language: String = "fr-FR",
    val title: String = "",
    val cast: List<WhoCastLine> = emptyList(),
    val local: List<WhoLocalFace> = emptyList(),
    val face: FaceBox? = null,
    val animated: Boolean = false,
)

/** Acteur retenu par l'IA dans `WhoAiAnswer`. */
@Serializable
data class WhoAiActor(
    val id: Int? = null,
    val name: String,
    val note: String = "",
    val profilePath: String? = null,
    val birthday: String? = null,
    val deathday: String? = null,
    val age: Int? = null,
)

/** Personnage identifié dans `WhoAiAnswer`. */
@Serializable
data class WhoAiCharacter(
    val name: String,
    val note: String = "",
)

/** Autre rôle connu de l'acteur dans `WhoAiAnswer`. */
@Serializable
data class WhoAiOtherRole(
    val title: String,
    val year: Int? = null,
)

/** Réponse de `POST /{config}/lt/who-ai` (contrat `WhoAiAnswer` de `services/core/src/lt/who-ai.ts`). */
@Serializable
data class WhoAiAnswer(
    val ok: Boolean,
    val intro: String,
    val actor: WhoAiActor? = null,
    val character: WhoAiCharacter? = null,
    val otherRole: WhoAiOtherRole? = null,
    val trivia: List<String> = emptyList(),
    val model: String = "",
)
