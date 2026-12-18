package app.laststream.player

import java.awt.image.BufferedImage
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min

/**
 * Détecteur de visages frontal multi-échelles basé sur la cascade d'arbres de décision PICO
 * (N. Markus et al., « Object Detection with Pixel Intensity Comparisons Organized in Decision Trees »,
 * cascade `facefinder` sous licence BSD/MIT, poids de feuilles quantifiés sur 8 bits).
 *
 * Travaille uniquement en luminance (niveaux de gris) : insensible à l'étalonnage cinéma, aux barbes,
 * aux décors beiges/désertiques et aux scènes sombres. Évalué à 0° et 180° (têtes à l'envers).
 */
internal object PicoFaceDetector {
    private const val MODEL_FILE = "pico_facefinder_q8.bin"
    private const val RESOURCE_PATH = "/pico_facefinder_q8.bin"
    private const val MAX_GRID_W = 480
    private const val MAX_FACES = 8
    private const val SCALE_FACTOR = 1.1f
    private const val SHIFT_FACTOR = 0.1f
    private const val CLUSTER_IOU = 0.2f
    private const val MERGE_OVERLAP = 0.45f
    private const val MIN_UPRIGHT_Q = 3.5f
    private const val MIN_FLIPPED_Q = 7.0f

    private class Cascade(
        val tdepth: Int,
        val ntrees: Int,
        val codes: ByteArray,
        val preds: FloatArray,
        val thresholds: FloatArray,
    ) {
        val codeStride = 4 * ((1 shl tdepth) - 1)
        val predStride = 1 shl tdepth
    }

    private data class RawHit(val r: Float, val c: Float, val s: Float, val q: Float)

    private val cascade: Cascade by lazy { loadCascade() }

    fun detect(image: BufferedImage): List<DetectedRegion> {
        if (image.width < 16 || image.height < 16) return emptyList()
        val upright = detectPass(image, upsideDown = false)
        val flipped = detectPass(image, upsideDown = true)
        return mergeDetections(upright, flipped).take(MAX_FACES)
    }

    private fun detectPass(image: BufferedImage, upsideDown: Boolean): List<DetectedRegion> {
        val w = min(image.width, MAX_GRID_W).coerceAtLeast(1)
        val h = ((image.height.toLong() * w) / image.width.coerceAtLeast(1)).toInt().coerceAtLeast(1)
        val gray = toGrayscale(image, w, h, rotated180 = upsideDown)
        val raw = scanCascade(gray, w, h, cascade)
        val minQ = if (upsideDown) MIN_FLIPPED_Q else MIN_UPRIGHT_Q
        return cluster(raw)
            .filter { it.q >= minQ }
            .map { toRegion(it, w, h, upsideDown) }
    }

    private fun toGrayscale(src: BufferedImage, w: Int, h: Int, rotated180: Boolean): IntArray {
        val out = IntArray(w * h)
        val srcW = src.width
        val srcH = src.height
        for (gy in 0 until h) {
            val sy = ((gy * srcH + srcH / 2) / h).coerceIn(0, srcH - 1)
            val py = if (rotated180) srcH - 1 - sy else sy
            val row = gy * w
            for (gx in 0 until w) {
                val sx = ((gx * srcW + srcW / 2) / w).coerceIn(0, srcW - 1)
                val px = if (rotated180) srcW - 1 - sx else sx
                val rgb = src.getRGB(px, py)
                val r = (rgb shr 16) and 0xFF
                val g = (rgb shr 8) and 0xFF
                val b = rgb and 0xFF
                out[row + gx] = (77 * r + 150 * g + 29 * b) shr 8
            }
        }
        return out
    }

    private fun scanCascade(gray: IntArray, w: Int, h: Int, c: Cascade): List<RawHit> {
        val hits = ArrayList<RawHit>()
        val minDim = min(w, h).toFloat()
        var s = max(24f, minDim * 0.08f)
        val maxS = minDim * 0.92f
        while (s <= maxS) {
            val step = max(2, (s * SHIFT_FACTOR).toInt())
            val half = (s * 0.5f).toInt() + 1
            val rEnd = h - half
            val cEnd = w - half
            var r = half
            while (r < rEnd) {
                var col = half
                while (col < cEnd) {
                    val q = classify(gray, w, r, col, s.toInt(), c)
                    if (q > 0f) hits += RawHit(r.toFloat(), col.toFloat(), s, q)
                    col += step
                }
                r += step
            }
            s *= SCALE_FACTOR
        }
        return hits
    }

    private fun classify(gray: IntArray, w: Int, r: Int, col: Int, s: Int, cas: Cascade): Float {
        val r256 = r shl 8
        val c256 = col shl 8
        val codes = cas.codes
        val preds = cas.preds
        val thresholds = cas.thresholds
        var score = 0f
        var codeBase = 0
        var predBase = 0
        for (t in 0 until cas.ntrees) {
            var idx = 1
            for (d in 0 until cas.tdepth) {
                val o = codeBase + ((idx - 1) shl 2)
                val r1 = (r256 + codes[o] * s) shr 8
                val c1 = (c256 + codes[o + 1] * s) shr 8
                val r2 = (r256 + codes[o + 2] * s) shr 8
                val c2 = (c256 + codes[o + 3] * s) shr 8
                idx = (idx shl 1) + if (gray[r1 * w + c1] <= gray[r2 * w + c2]) 1 else 0
            }
            score += preds[predBase + idx - cas.predStride]
            if (score <= thresholds[t]) return -1f
            codeBase += cas.codeStride
            predBase += cas.predStride
        }
        return score - thresholds[cas.ntrees - 1]
    }

    private fun cluster(hits: List<RawHit>): List<RawHit> {
        if (hits.isEmpty()) return emptyList()
        val sorted = hits.sortedByDescending { it.q }
        val used = BooleanArray(sorted.size)
        val out = ArrayList<RawHit>()
        for (i in sorted.indices) {
            if (used[i]) continue
            used[i] = true
            val seed = sorted[i]
            var sumR = seed.r
            var sumC = seed.c
            var sumS = seed.s
            var sumQ = seed.q
            var count = 1
            for (j in i + 1 until sorted.size) {
                if (used[j]) continue
                if (hitIou(seed, sorted[j]) > CLUSTER_IOU) {
                    used[j] = true
                    sumR += sorted[j].r
                    sumC += sorted[j].c
                    sumS += sorted[j].s
                    sumQ += sorted[j].q
                    count++
                }
            }
            out += RawHit(sumR / count, sumC / count, sumS / count, sumQ)
        }
        return out
    }

    private fun hitIou(a: RawHit, b: RawHit): Float {
        val overR = max(0f, min(a.r + a.s * 0.5f, b.r + b.s * 0.5f) - max(a.r - a.s * 0.5f, b.r - b.s * 0.5f))
        val overC = max(0f, min(a.c + a.s * 0.5f, b.c + b.s * 0.5f) - max(a.c - a.s * 0.5f, b.c - b.s * 0.5f))
        val inter = overR * overC
        val union = a.s * a.s + b.s * b.s - inter
        return if (union <= 0f) 0f else inter / union
    }

    private fun toRegion(hit: RawHit, w: Int, h: Int, upsideDown: Boolean): DetectedRegion {
        val halfW = hit.s * 0.52f
        val halfH = hit.s * 0.62f
        val nx = ((hit.c - halfW) / w).coerceIn(0f, 1f)
        val ny = ((hit.r - halfH) / h).coerceIn(0f, 1f)
        val nw = ((hit.c + halfW) / w - nx).coerceIn(0f, 1f - nx)
        val nh = ((hit.r + halfH) / h - ny).coerceIn(0f, 1f - ny)
        val conf = (hit.q / (hit.q + 15f)).coerceIn(0f, 1f)
        return if (upsideDown) {
            DetectedRegion((1f - nx - nw).coerceIn(0f, 1f), (1f - ny - nh).coerceIn(0f, 1f), nw, nh, true, conf)
        } else {
            DetectedRegion(nx, ny, nw, nh, false, conf)
        }
    }

    private fun mergeDetections(upright: List<DetectedRegion>, flipped: List<DetectedRegion>): List<DetectedRegion> {
        val kept = upright.toMutableList()
        for (f in flipped) {
            val hit = kept.indexOfFirst { overlap(it, f) > MERGE_OVERLAP }
            if (hit < 0) kept += f
            else if (f.confidence > kept[hit].confidence + 0.05f) kept[hit] = f
        }
        return kept.sortedBy { it.x }
    }

    private fun overlap(a: DetectedRegion, b: DetectedRegion): Float {
        val minArea = min(a.w * a.h, b.w * b.h)
        if (minArea <= 0f) return 0f
        val iw = min(a.x + a.w, b.x + b.w) - max(a.x, b.x)
        val ih = min(a.y + a.h, b.y + b.h) - max(a.y, b.y)
        return if (iw <= 0f || ih <= 0f) 0f else ((iw * ih) / minArea).coerceIn(0f, 1f)
    }

    private fun readModelBytes(): ByteArray {
        val resDir = System.getProperty("compose.application.resources.dir")
        if (!resDir.isNullOrBlank()) {
            val f = File(resDir, MODEL_FILE)
            if (f.isFile) return f.readBytes()
        }
        PicoFaceDetector::class.java.getResourceAsStream(RESOURCE_PATH)?.use { return it.readBytes() }
        val dev = File("player/assets/$MODEL_FILE").takeIf { it.isFile }
            ?: File("apps/native/player/assets/$MODEL_FILE").takeIf { it.isFile }
        if (dev != null) return dev.readBytes()
        error("Modèle PICO introuvable : $MODEL_FILE")
    }

    private fun loadCascade(): Cascade {
        val bytes = readModelBytes()
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val tdepth = bb.int
        val ntrees = bb.int
        val codeStride = 4 * ((1 shl tdepth) - 1)
        val predStride = 1 shl tdepth
        val codes = ByteArray(ntrees * codeStride)
        val preds = FloatArray(ntrees * predStride)
        val thresholds = FloatArray(ntrees)
        for (t in 0 until ntrees) {
            bb.get(codes, t * codeStride, codeStride)
            val base = t * predStride
            for (i in 0 until predStride) preds[base + i] = bb.get() / 127f
            thresholds[t] = bb.float
        }
        return Cascade(tdepth, ntrees, codes, preds, thresholds)
    }
}
