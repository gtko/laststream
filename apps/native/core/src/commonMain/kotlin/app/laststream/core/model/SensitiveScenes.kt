package app.laststream.core.model

import kotlin.math.exp
import kotlin.math.sqrt

/** Catégories de scènes sensibles (web : `SENSITIVE_CATEGORIES`, data/sensitivePrefs.ts) ; [id] est celui du réglage. */
enum class SensitiveCategory(val id: String) {
    Nudity("nudity"),
    Suggestive("suggestive"),
    Blood("blood"),
    Monster("monster"),
    ;

    companion object {
        fun of(ids: Collection<String>): Set<SensitiveCategory> = entries.filter { it.id in ids }.toSet()
    }
}

/** Tête d'une catégorie : régression logistique sur l'empreinte de l'image, et seuil au-delà duquel l'image est signalée. */
class SensitiveHead(val weights: FloatArray, val bias: Double, val threshold: Double)

/** Calculs purs du masquage (web : sensitive/classify.ts) : image vers tenseur, empreinte vers probabilités. */
object SensitiveScoring {
    /** Côté de l'image donnée au modèle : l'image entière y est réduite, sans recadrage. */
    const val SIZE = 224
    private val MEAN = floatArrayOf(0.48145466f, 0.4578275f, 0.40821073f)
    private val STD = floatArrayOf(0.26862954f, 0.26130258f, 0.27577711f)

    /** Pixels ARVB de [SIZE] × [SIZE] vers le tenseur [1, 3, 224, 224] normalisé comme CLIP. */
    fun tensor(argb: IntArray): FloatArray {
        val n = SIZE * SIZE
        require(argb.size == n) { "sensitive_bad_frame" }
        val out = FloatArray(3 * n)
        for (i in 0 until n) {
            for (c in 0..2) out[c * n + i] = ((argb[i] shr (16 - 8 * c) and 0xFF) / 255f - MEAN[c]) / STD[c]
        }
        return out
    }

    /** Probabilité (0 à 1) d'une catégorie pour une empreinte, normalisée ici comme à l'entraînement. */
    fun score(embedding: FloatArray, head: SensitiveHead): Double {
        val norm = sqrt(embedding.sumOf { it.toDouble() * it }).takeIf { it > 0 } ?: 1.0
        var z = head.bias
        for (i in head.weights.indices) z += head.weights[i] * (embedding.getOrElse(i) { 0f } / norm)
        return 1 / (1 + exp(-z))
    }

    /** Catégories choisies ([wanted]) qui dépassent leur seuil. */
    fun flagged(embedding: FloatArray, heads: Map<SensitiveCategory, SensitiveHead>, wanted: Set<SensitiveCategory>): Set<SensitiveCategory> =
        wanted.filter { c -> heads[c]?.let { score(embedding, it) >= it.threshold } == true }.toSet()
}

/** Image à masquer maintenant, et catégories qui ont déclenché le masquage (pour l'étiquette). */
data class SensitiveDecision(val hidden: Boolean, val reasons: Set<SensitiveCategory> = emptySet()) {
    companion object {
        val Clear = SensitiveDecision(hidden = false)
    }
}

/**
 * Quand masquer (web : `SceneGate`, sensitive/decide.ts) : dès la première image signalée, puis tant qu'il en arrive et
 * [holdMs] après la dernière, pour qu'une scène ne clignote pas. Un saut dans la vidéo repart de zéro ([reset]).
 */
class SceneGate(private val holdMs: Long = HOLD_MS) {
    private var until = 0L
    private var reasons: Set<SensitiveCategory> = emptySet()

    /** Résultat d'une image analysée à l'instant [now] (ms). */
    fun push(hits: Set<SensitiveCategory>, now: Long): SensitiveDecision {
        if (hits.isNotEmpty()) {
            reasons = if (now <= until) reasons + hits else hits
            until = now + holdMs
        }
        return state(now)
    }

    fun state(now: Long): SensitiveDecision = if (now < until) SensitiveDecision(true, reasons) else SensitiveDecision.Clear

    fun reset() {
        until = 0
        reasons = emptySet()
    }

    companion object {
        const val HOLD_MS = 2_000L
    }
}
