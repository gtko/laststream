package app.laststream.core.model

import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi

/**
 * Logique pure de « Qui est à l'écran ? » (parité `apps/web/src/player/sessionWho.ts`, `turned.ts`, `match.ts`, `whoView.ts`) :
 * détection des titres d'animation, filtrage du casting illustré, retournement 180° des têtes à l'envers et fusion.
 */
object WhoLogic {
    private val VOICE_ROLE = Regex("""[(\[](?:voice|voix|voz|voce|stimme)\b""", RegexOption.IGNORE_CASE)
    private val ROLE_TAG = Regex("""\s*[(\[](?:voice|voix|voz|voce|stimme|uncredited|non crédité)[^)\]]*[)\]]""", RegexOption.IGNORE_CASE)
    private val LIVE_ACTION_EXCEPTIONS = setOf("movie:133701")

    /**
     * Titre d'animation (LAST-1719) : genre Animation sur TMDB, ou majorité de rôles de doublage parmi les 10 premiers.
     * Les exceptions live-action (ex. Tears of Steel `movie:133701`) restent traitées comme prises de vues réelles.
     */
    fun isAnimatedTitle(genres: List<String>, cast: List<CastMember>, titleKey: String? = null): Boolean {
        if (titleKey != null && titleKey in LIVE_ACTION_EXCEPTIONS) return false
        if (genres.any { it.equals("animation", ignoreCase = true) || it.trim() == "16" }) return true
        val top = cast.take(10)
        val voiced = top.count { member -> member.character?.let { VOICE_ROLE.containsMatchIn(it) } == true }
        return top.size >= 3 && voiced * 2 >= top.size
    }

    /** Casting illustré : seuls les acteurs avec identifiant et portrait sont retenus. */
    fun filterPhotoCast(cast: List<CastMember>): List<CastMember> =
        cast.filter { it.id.isNotBlank() && !it.photoUrl.isNullOrBlank() }

    /**
     * Ramène un cadre normalisé [0..1] détecté sur une image retournée à 180° dans le repère droit (parité `turned.ts`).
     * Involution : `flipBox180(flipBox180(b)) == b` pour tout cadre valide dans [0..1].
     */
    fun flipBox180(box: FaceBox): FaceBox {
        val w = box.w.coerceIn(0f, 1f)
        val h = box.h.coerceIn(0f, 1f)
        val x = (1f - box.x - w).coerceIn(0f, 1f)
        val y = (1f - box.y - h).coerceIn(0f, 1f)
        return FaceBox(x = x, y = y, w = w, h = h)
    }

    /** Part commune de deux cadres rapportée au plus petit (0..1), comme `overlapRatio` de `match.ts`. */
    fun overlapRatio(a: FaceBox, b: FaceBox): Float {
        val minArea = minOf(a.w * a.h, b.w * b.h)
        if (minArea <= 0f) return 0f
        val iw = minOf(a.x + a.w, b.x + b.w) - maxOf(a.x, b.x)
        val ih = minOf(a.y + a.h, b.y + b.h) - maxOf(a.y, b.y)
        if (iw <= 0f || ih <= 0f) return 0f
        return ((iw * ih) / minArea).coerceIn(0f, 1f)
    }

    /**
     * Fusionne les visages détectés à 0° et ceux détectés sur l'image retournée à 180°.
     * Les visages retournés sont ramenés dans le repère droit et marqués `upsideDown = true`.
     * En cas de chevauchement > [overlapThreshold], garde le meilleur score (droit en cas d'égalité, comme `turned.ts`).
     */
    fun mergeUprightAndFlipped(
        upright: List<DetectedFace>,
        flipped: List<DetectedFace>,
        overlapThreshold: Float = 0.5f,
    ): List<DetectedFace> {
        val kept = upright.map { it.copy(upsideDown = false) }.toMutableList()
        for (raw in flipped) {
            val turned = DetectedFace(flipBox180(raw.box), upsideDown = true, confidence = raw.confidence)
            val hit = kept.indexOfFirst { overlapRatio(it.box, turned.box) > overlapThreshold }
            if (hit < 0) {
                kept += turned
            } else if (turned.confidence > kept[hit].confidence) {
                kept[hit] = turned
            }
        }
        return kept.sortedBy { it.box.x }
    }

    /** « Aang (voice) », « Aang (voix) » → « Aang ». */
    fun characterName(role: String): String = role.replace(ROLE_TAG, "").trim()

    /** « google/gemini-4-hydrogen » → « Gemini 4 Hydrogen ». */
    fun formatModelName(modelId: String): String {
        val base = modelId.substringAfterLast('/').ifBlank { modelId }
        return base.split('-', '_', ':').filter { it.isNotBlank() }
            .joinToString(" ") { w -> w.replaceFirstChar { it.uppercaseChar() } }
    }

    /** Encode un JPEG en data URL acceptée par `/lt/who-ai`. */
    @OptIn(ExperimentalEncodingApi::class)
    fun toJpegDataUrl(jpeg: ByteArray): String = "data:image/jpeg;base64," + Base64.encode(jpeg)
}
