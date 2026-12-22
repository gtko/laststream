package app.laststream.core.model.faces

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Tête humaine ou dessinée repérée par le détecteur de têtes, dans l'image d'origine. */
data class CharHead(val box: FaceBox, val score: Float)

/** Personnage et ressemblance (cosinus) d'une tête à ses images. */
data class CharScore(val key: String, val score: Float)

/** Image d'un personnage : [named], image du personnage lui-même (wiki, AniList) ; sinon image du titre où il figure. */
data class CharImage(val url: String, val named: Boolean)

/** Personnage à reconnaître : [person] est l'affichage (nom du personnage, comédien en rôle), sa clé dans [CastFace.charKey]. */
data class CharRef(val key: String, val person: CastFace, val images: List<CharImage>)

/** Verdict pour une tête : personnage nommé (sûr, ou seulement probable) ou null, et sa marge sur le 2e. */
data class CharVerdict(val key: String?, val likely: Boolean, val margin: Float)

/**
 * Personnages dessinés ou numériques (web : faces/charModel.ts, LAST-1719) : calculs purs autour des deux modèles libres,
 * DINOv2-small int8 (empreinte d'une tête) et le détecteur de têtes humaines et dessinées (deepghs/anime_head_detection).
 */
object CharModel {
    /** Côté de l'image donnée à DINOv2 (multiple de 14). */
    const val EMB_SIZE = 224
    /** Côté de l'image donnée au détecteur de têtes. */
    const val HEAD_SIZE = 640
    /** Largeur de la couche cachée de DINOv2-small ; l'empreinte met bout à bout le jeton CLS et la moyenne des morceaux. */
    const val HIDDEN = 384
    const val EMB_DIM = 2 * HIDDEN
    /** Seuil du détecteur : un peu sous celui conseillé (0,365) pour les têtes de trois-quarts ou dans l'ombre. */
    const val HEAD_THRESHOLD = 0.3f
    /** Têtes gardées au plus sur une image (les plus sûres). */
    const val MAX_HEADS = 6
    /** Nom donné seulement si le personnage devance le 2e d'au moins cette marge (9 réponses justes sur 10 au banc). */
    const val MARGIN = 0.04f
    /** Marge au-delà de laquelle le nom est donné sans pourcentage (sûr). */
    const val SURE_MARGIN = 0.08f
    /** Ressemblance minimale (cosinus) pour nommer. */
    const val MIN_SCORE = 0.5f
    /** Gris du fond de l'image carrée du détecteur (comme à l'entraînement de YOLO). */
    const val PAD_GRAY = 114

    private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
    private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)

    /** Pixels en plans R, G, B séparés de 0 à 1 ; [normalize] : centrés-réduits comme à l'entraînement de DINOv2. */
    fun rgbPlanes(src: Pixels, normalize: Boolean): FloatArray {
        val n = src.width * src.height
        val out = FloatArray(3 * n)
        for (i in 0 until n) {
            val c = src.argb[i]
            for (ch in 0 until 3) {
                val x = ((c shr (16 - 8 * ch)) and 0xFF) / 255f
                out[ch * n + i] = if (normalize) (x - MEAN[ch]) / STD[ch] else x
            }
        }
        return out
    }

    /**
     * Image posée dans un carré de [size] (grand côté à la taille du carré, en haut à gauche) sur fond gris [PAD_GRAY],
     * entrée du détecteur de têtes ; renvoie aussi l'échelle appliquée.
     */
    fun square(src: Pixels, size: Int = HEAD_SIZE): Pair<Pixels, Float> {
        val scale = size.toFloat() / max(1, max(src.width, src.height))
        val w = (src.width * scale).roundToInt().coerceIn(1, size)
        val h = (src.height * scale).roundToInt().coerceIn(1, size)
        val small = FacePixels.resize(src, w, h)
        val gray = (0xFF shl 24) or (PAD_GRAY shl 16) or (PAD_GRAY shl 8) or PAD_GRAY
        val out = IntArray(size * size) { k -> val x = k % size; val y = k / size; if (x < w && y < h) small[x, y] else gray }
        return Pixels(size, size, out) to scale
    }

    /** Zone [zone] de l'image ramenée à [EMB_SIZE] × [EMB_SIZE] (entrée de DINOv2) ; toute l'image si null. */
    fun embedInput(src: Pixels, zone: FaceBox? = null): Pixels {
        val part = zone?.let { FacePixels.cropBox(src, it) }?.takeIf { it.width > 0 && it.height > 0 } ?: src
        return FacePixels.resize(part, EMB_SIZE, EMB_SIZE)
    }

    /** Empreinte tirée de la dernière couche de DINOv2 (jetons × 384) : CLS puis moyenne des morceaux d'image, norme 1. */
    fun pooled(hidden: FloatArray, tokens: Int): FloatArray {
        val out = FloatArray(EMB_DIM)
        for (d in 0 until HIDDEN) out[d] = hidden.getOrElse(d) { 0f }
        for (t in 1 until tokens) {
            val base = t * HIDDEN
            for (d in 0 until HIDDEN) out[HIDDEN + d] += hidden.getOrElse(base + d) { 0f }
        }
        val k = max(1, tokens - 1)
        for (d in 0 until HIDDEN) out[HIDDEN + d] /= k
        return FaceVectors.unit(out)
    }

    /**
     * Sortie YOLO du détecteur (`[5][n]` : centre x, centre y, largeur, hauteur, score, dans l'image carrée de 640) en
     * cadres dans l'image d'origine ([scale] : rapport 640 / grand côté), après suppression des doublons.
     */
    fun parseHeads(out: FloatArray, n: Int, scale: Float, threshold: Float = HEAD_THRESHOLD, maxHeads: Int = MAX_HEADS): List<CharHead> {
        val found = ArrayList<CharHead>()
        for (i in 0 until n) {
            val score = out.getOrElse(4 * n + i) { 0f }
            if (score < threshold) continue
            val cx = out[i]
            val cy = out[n + i]
            val w = out[2 * n + i]
            val h = out[3 * n + i]
            found += CharHead(FaceBox((cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale), score)
        }
        found.sortByDescending { it.score }
        val kept = ArrayList<CharHead>()
        for (b in found) {
            if (kept.all { FaceGeometry.iou(b.box, it.box) < 0.5f }) kept += b
            if (kept.size >= maxHeads) break
        }
        return kept
    }

    /** Carré autour d'une tête, un quart plus large (cheveux, oreilles, casque), rogné aux bords de l'image. */
    fun headSquare(b: FaceBox, width: Int, height: Int, pad: Float = 0.25f): FaceBox {
        val side = max(b.width, b.height) * (1 + pad)
        val cx = b.x + b.width / 2
        val cy = b.y + b.height / 2
        val x = max(0f, cx - side / 2)
        val y = max(0f, cy - side / 2)
        return FaceBox(x, y, min(width.toFloat(), cx + side / 2) - x, min(height.toFloat(), cy + side / 2) - y)
    }

    /** Personnages du plus ressemblant au moins ressemblant : meilleur cosinus parmi leurs empreintes. */
    fun rank(v: FloatArray, refs: Map<String, List<FloatArray>>): List<CharScore> =
        refs.filterValues { it.isNotEmpty() }
            .map { (key, prints) -> CharScore(key, prints.maxOf { FaceVectors.dot(v, it) }) }
            .sortedByDescending { it.score }

    /** Verdict pour une tête : personnage nommé (sûr ou probable) si sa marge et sa ressemblance suffisent. */
    fun verdict(ranked: List<CharScore>): CharVerdict {
        val top = ranked.firstOrNull() ?: return CharVerdict(null, false, 0f)
        val margin = top.score - (ranked.getOrNull(1)?.score ?: 0f)
        if (top.score < MIN_SCORE || margin < MARGIN) return CharVerdict(null, false, margin)
        return CharVerdict(top.key, margin < SURE_MARGIN, margin)
    }

    /** Pourcentage montré : cosinus 0,45 → 0 %, 0,85 → 100 % (plage des réponses du banc). */
    fun likeness(score: Float): Int = if (score.isNaN()) 0 else (((score - 0.45f) / 0.4f).coerceIn(0f, 1f) * 100).roundToInt()
}
