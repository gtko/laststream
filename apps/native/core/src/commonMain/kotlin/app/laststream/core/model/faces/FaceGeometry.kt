package app.laststream.core.model.faces

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Similitude x' = a·x − b·y + tx, y' = b·x + a·y + ty (rotation, échelle, translation). */
data class Similarity(val a: Float, val b: Float, val tx: Float, val ty: Float) {
    fun apply(p: FacePoint) = FacePoint(a * p.x - b * p.y + tx, b * p.x + a * p.y + ty)

    /** Transformation réciproque (l'identité si la similitude est dégénérée). */
    fun inverse(): Similarity {
        val d = a * a + b * b
        if (d == 0f) return Similarity(1f, 0f, 0f, 0f)
        val ia = a / d
        val ib = -b / d
        return Similarity(ia, ib, -(ia * tx - ib * ty), -(ib * tx + ia * ty))
    }
}

/** Géométrie des cadres et des repères de visage (web : faces/match.ts, sface.ts). Pur. */
object FaceGeometry {
    /** Repères du visage aligné de 112 × 112 pixels attendu par SFace / ArcFace (yeux, nez, coins de la bouche). */
    val TEMPLATE_112 = listOf(
        FacePoint(38.2946f, 51.6963f), FacePoint(73.5318f, 51.5014f), FacePoint(56.0252f, 71.7366f),
        FacePoint(41.5493f, 92.3655f), FacePoint(70.7299f, 92.2041f),
    )

    /** Part commune de deux cadres, rapportée au plus petit : au-delà de 0,5, c'est le même visage vu deux fois. */
    fun overlapRatio(a: FaceBox, b: FaceBox): Float {
        val inter = intersection(a, b)
        if (inter <= 0f) return 0f
        val small = min(a.area, b.area)
        return if (small <= 0f) 0f else inter / small
    }

    /** Intersection sur union de deux cadres (0 à 1). */
    fun iou(a: FaceBox, b: FaceBox): Float {
        val inter = intersection(a, b)
        val union = a.area + b.area - inter
        return if (inter <= 0f || union <= 0f) 0f else inter / union
    }

    private fun intersection(a: FaceBox, b: FaceBox): Float {
        val w = min(a.right, b.right) - max(a.x, b.x)
        val h = min(a.bottom, b.bottom) - max(a.y, b.y)
        return if (w <= 0f || h <= 0f) 0f else w * h
    }

    /** Suppression des doublons : les détections les plus sûres d'abord, une autre est écartée si elle recouvre une gardée. */
    fun nms(found: List<FaceDetection>, iouMax: Float = 0.3f, max: Int = Int.MAX_VALUE): List<FaceDetection> {
        val kept = mutableListOf<FaceDetection>()
        for (d in found.sortedByDescending { it.score }) {
            if (kept.size >= max) break
            if (kept.all { iou(it.box, d.box) <= iouMax }) kept += d
        }
        return kept
    }

    /**
     * Tuiles carrées qui couvrent l'image en se chevauchant (web : `tiles`, LAST-1717) : le détecteur réduit son entrée à
     * 640 pixels, les petits visages d'un plan large y disparaîtraient ; découpée, l'image les garde visibles.
     */
    fun tiles(width: Int, height: Int, size: Int = 640, overlap: Float = 0.25f): List<FaceBox> {
        if (width <= size * 1.2f && height <= size * 1.2f) return emptyList()
        val step = size * (1 - overlap)
        fun along(len: Int): List<Int> {
            if (len <= size) return listOf(0)
            val n = ceil((len - size) / step).toInt() + 1
            return List(n) { i -> (i.toFloat() * (len - size) / (n - 1)).roundToInt() }
        }
        val w = min(size, width).toFloat()
        val h = min(size, height).toFloat()
        return along(height).flatMap { y -> along(width).map { x -> FaceBox(x.toFloat(), y.toFloat(), w, h) } }
    }

    /**
     * Place d'un cadre de l'image source sur la surface affichée, image entière visible (bandes noires, `contain`) :
     * coordonnées relatives au coin de la surface.
     */
    fun onScreen(box: FaceBox, srcW: Float, srcH: Float, viewW: Float, viewH: Float): FaceBox {
        if (srcW <= 0f || srcH <= 0f) return FaceBox(0f, 0f, 0f, 0f)
        val s = min(viewW / srcW, viewH / srcH)
        val ox = (viewW - srcW * s) / 2
        val oy = (viewH - srcH * s) / 2
        return FaceBox(ox + box.x * s, oy + box.y * s, box.width * s, box.height * s)
    }

    /** Même passage pour un point (repères du scan). */
    fun onScreen(p: FacePoint, srcW: Float, srcH: Float, viewW: Float, viewH: Float): FacePoint {
        val b = onScreen(FaceBox(p.x, p.y, 0f, 0f), srcW, srcH, viewW, viewH)
        return FacePoint(b.x, b.y)
    }

    /**
     * Vu nettement de profil (web : `isProfile`, LAST-1714) : nez sorti de l'intervalle des yeux, ou presque collé à l'un
     * d'eux. De profil franc, les ressemblances de SFace ne veulent rien dire : on ne propose aucun nom.
     */
    fun isProfile(points: List<FacePoint>): Boolean {
        if (points.size < 3) return false
        val left = points[0].x
        val right = points[1].x
        val nose = points[2].x
        val lo = min(left, right)
        val hi = max(left, right)
        val margin = (hi - lo) * PROFILE_OUTSIDE
        if (nose < lo - margin || nose > hi + margin) return true
        val a = abs(nose - left)
        val b = abs(right - nose)
        val big = max(a, b)
        return big > 0f && min(a, b) / big < PROFILE_RATIO
    }

    /**
     * Les repères dessinent-ils un visage humain ? Yeux au-dessus du nez, nez au-dessus de la bouche, écart des yeux et
     * largeur de la bouche dans des proportions humaines (web : `plausibleFace`, LAST-1732, avec les 5 repères de YuNet).
     */
    fun plausible(points: List<FacePoint>, box: FaceBox): Boolean {
        if (points.size < 5) return false
        val (eyeL, eyeR, nose, mouthL, mouthR) = points
        val eyes = hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y)
        if (eyes < box.width * 0.12f || eyes > box.width * 0.8f) return false
        val eyeY = (eyeL.y + eyeR.y) / 2
        val mouthY = (mouthL.y + mouthR.y) / 2
        if (!(eyeY < nose.y && nose.y < mouthY + eyes * 0.1f)) return false
        val height = mouthY - eyeY
        if (height < eyes * 0.35f || height > eyes * 2f) return false
        val mouthW = hypot(mouthR.x - mouthL.x, mouthR.y - mouthL.y)
        return mouthW > eyes * 0.3f && mouthW < eyes * 1.6f
    }

    /** Similitude qui envoie au mieux [src] sur [dst] au sens des moindres carrés (web : `similarity` de sface.ts). */
    fun similarity(src: List<FacePoint>, dst: List<FacePoint>): Similarity {
        val n = min(src.size, dst.size)
        if (n == 0) return Similarity(1f, 0f, 0f, 0f)
        val ms = mean(src.take(n))
        val md = mean(dst.take(n))
        var re = 0.0
        var im = 0.0
        var den = 0.0
        for (i in 0 until n) {
            val sx = src[i].x - ms.x
            val sy = src[i].y - ms.y
            val dx = dst[i].x - md.x
            val dy = dst[i].y - md.y
            re += sx * dx + sy * dy
            im += sx * dy - sy * dx
            den += sx * sx + sy * sy
        }
        val a = if (den != 0.0) (re / den).toFloat() else 1f
        val b = if (den != 0.0) (im / den).toFloat() else 0f
        return Similarity(a, b, md.x - (a * ms.x - b * ms.y), md.y - (b * ms.x + a * ms.y))
    }

    private fun mean(pts: List<FacePoint>) = FacePoint(pts.sumOf { it.x.toDouble() }.toFloat() / pts.size, pts.sumOf { it.y.toDouble() }.toFloat() / pts.size)

    /** Cadre agrandi de [margin] de chaque côté, rogné aux bords de l'image (recadrage autour d'une tête). */
    fun padded(b: FaceBox, margin: Float, width: Int, height: Int): FaceBox {
        val x = max(0f, b.x - b.width * margin)
        val y = max(0f, b.y - b.height * margin)
        val r = min(width.toFloat(), b.right + b.width * margin)
        val btm = min(height.toFloat(), b.bottom + b.height * margin)
        return FaceBox(x, y, max(0f, r - x), max(0f, btm - y))
    }

    /** Nez sorti de l'intervalle des yeux d'au moins cette part de l'écart entre les yeux : profil franc. */
    private const val PROFILE_OUTSIDE = 0.1f
    /** Distance du nez à l'œil le plus proche, rapportée à l'autre, en dessous de laquelle le visage est de profil. */
    private const val PROFILE_RATIO = 0.1f
}
