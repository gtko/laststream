package app.laststream.player

import java.awt.image.BufferedImage
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Détecteur de visages léger pur Kotlin pour le bureau (0 dépendance native, 0 octet ajouté au binaire) :
 * - réduction sur une grille ≤ 160 px de large + table d'aire sommée (image intégrale) en O(W×H) ;
 * - segmentation peau adaptative en YCbCr tolérant la pénombre cinéma (luma ≥ 22) ;
 * - découpage des composantes trop hautes (visage + cou/buste) ou trop larges (deux visages côte à côte) ;
 * - rejet des aplats chauds (murs beiges, bois) via variance de luminance interne ;
 * - score structurel visage (bande yeux vs front/joues, arête du nez, symétrie) évalué à 0° et 180° (têtes à l'envers).
 */
internal object SkinFaceDetector {
    private const val GRID_MAX_W = 160
    private const val MAX_FACES = 8
    private const val MIN_AREA_RATIO = 0.004f
    private const val MAX_AREA_RATIO = 0.42f
    private const val MIN_FILL = 0.32f
    private const val MIN_STD_DEV = 0.035f
    private const val MIN_EYE_SCORE_UPRIGHT = 0.18f
    private const val MIN_EYE_SCORE_FLIPPED = 0.38f
    private const val MIN_CONFIDENCE = 0.38f
    private const val OVERLAP_THRESHOLD = 0.5f
    private const val PAD_X_FRAC = 0.08f
    private const val PAD_TOP_FRAC = 0.08f
    private const val PAD_BOTTOM_FRAC = 0.08f

    private class Grid(
        val w: Int,
        val h: Int,
        val luma: FloatArray,
        val skin: BooleanArray,
        val sat: DoubleArray,
        val satSq: DoubleArray,
    ) {
        fun rectMean(x0: Int, y0: Int, x1: Int, y1: Int): Float {
            val a = x0.coerceIn(0, w)
            val b = y0.coerceIn(0, h)
            val c = x1.coerceIn(a, w)
            val d = y1.coerceIn(b, h)
            val count = (c - a) * (d - b)
            if (count <= 0) return 0f
            val sum = satSum(sat, a, b, c, d)
            return (sum / count).toFloat()
        }

        fun rectStdDev(x0: Int, y0: Int, x1: Int, y1: Int): Float {
            val a = x0.coerceIn(0, w)
            val b = y0.coerceIn(0, h)
            val c = x1.coerceIn(a, w)
            val d = y1.coerceIn(b, h)
            val count = (c - a) * (d - b)
            if (count <= 1) return 0f
            val mean = satSum(sat, a, b, c, d) / count
            val meanSq = satSum(satSq, a, b, c, d) / count
            return sqrt((meanSq - mean * mean).coerceAtLeast(0.0)).toFloat()
        }

        private fun satSum(table: DoubleArray, x0: Int, y0: Int, x1: Int, y1: Int): Double {
            val stride = w + 1
            return table[y1 * stride + x1] - table[y0 * stride + x1] - table[y1 * stride + x0] + table[y0 * stride + x0]
        }
    }

    private data class Blob(val minX: Int, val minY: Int, val maxX: Int, val maxY: Int, val pixels: Int)

    fun detect(image: BufferedImage): List<DetectedRegion> {
        if (image.width < 8 || image.height < 8) return emptyList()
        val upright = detectOnGrid(buildGrid(image, rotated180 = false), upsideDown = false)
        val flipped = detectOnGrid(buildGrid(image, rotated180 = true), upsideDown = true)
        return mergeDetections(upright, flipped).take(MAX_FACES)
    }

    private fun buildGrid(src: BufferedImage, rotated180: Boolean): Grid {
        val w = minOf(src.width, GRID_MAX_W).coerceAtLeast(1)
        val h = ((src.height.toLong() * w) / src.width.coerceAtLeast(1)).toInt().coerceAtLeast(1)
        val luma = FloatArray(w * h)
        val rawSkin = BooleanArray(w * h)
        val stride = w + 1
        val sat = DoubleArray((h + 1) * stride)
        val satSq = DoubleArray((h + 1) * stride)
        for (gy in 0 until h) {
            val sy = ((gy * src.height + src.height / 2) / h).coerceIn(0, src.height - 1)
            val srcY = if (rotated180) src.height - 1 - sy else sy
            var rowSum = 0.0
            var rowSq = 0.0
            for (gx in 0 until w) {
                val sx = ((gx * src.width + src.width / 2) / w).coerceIn(0, src.width - 1)
                val srcX = if (rotated180) src.width - 1 - sx else sx
                val rgb = src.getRGB(srcX, srcY)
                val r = (rgb shr 16) and 0xFF
                val g = (rgb shr 8) and 0xFF
                val b = rgb and 0xFF
                val idx = gy * w + gx
                val y = 0.299f * r + 0.587f * g + 0.114f * b
                val l = y / 255f
                luma[idx] = l
                rawSkin[idx] = isSkinYCbCr(r, g, b, y)
                rowSum += l
                rowSq += l * l
                val si = (gy + 1) * stride + (gx + 1)
                sat[si] = sat[si - stride] + rowSum
                satSq[si] = satSq[si - stride] + rowSq
            }
        }
        return Grid(w, h, luma, denoiseSkin(rawSkin, w, h), sat, satSq)
    }

    /** Retire les pixels peau isolés (1 voisin au plus) pour éviter de souder deux visages ou un fond bruité. */
    private fun denoiseSkin(raw: BooleanArray, w: Int, h: Int): BooleanArray {
        val out = BooleanArray(raw.size)
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                if (raw[row + x]) out[row + x] = skinNeighborCount(raw, w, h, x, y) >= 2
            }
        }
        return out
    }

    private fun skinNeighborCount(raw: BooleanArray, w: Int, h: Int, x: Int, y: Int): Int {
        val row = y * w
        var n = 0
        if (x > 0 && raw[row + x - 1]) n++
        if (x + 1 < w && raw[row + x + 1]) n++
        if (y > 0 && raw[row - w + x]) n++
        if (y + 1 < h && raw[row + w + x]) n++
        return n
    }

    /**
     * Segmentation peau tolérant l'éclairage cinéma (scènes sombres dès Y=22, teintes chaudes/froides)
     * tout en exigeant un minimum de chaleur rouge par rapport au bleu.
     */
    internal fun isSkinYCbCr(r: Int, g: Int, b: Int, y: Float): Boolean {
        if (y < 16f) return false
        val cb = 128f - 0.168736f * r - 0.331264f * g + 0.5f * b
        val cr = 128f + 0.5f * r - 0.418688f * g - 0.081312f * b
        return if (y >= 42f) {
            cb in 74f..129f && cr in 132f..176f && r > g && r > b + 10
        } else {
            cb in 76f..132f && cr in 130f..172f && r > b + 3 && r >= g
        }
    }

    private fun detectOnGrid(grid: Grid, upsideDown: Boolean): List<DetectedRegion> {
        val blobs = findBlobs(grid)
        val total = (grid.w * grid.h).toFloat()
        val out = mutableListOf<DetectedRegion>()
        for (blob in blobs) {
            for (candidate in expandCandidates(grid, blob)) {
                scoreBlob(grid, candidate, total, upsideDown)?.let { out += it }
            }
        }
        return nms(out)
    }

    private fun expandCandidates(grid: Grid, b: Blob): List<Blob> {
        val bw = b.maxX - b.minX + 1
        val bh = b.maxY - b.minY + 1
        val aspect = bh.toFloat() / bw.toFloat()
        if (aspect > 1.65f) {
            val headH = (bw * 1.28f).toInt().coerceIn(4, bh)
            val headMaxY = b.minY + headH - 1
            return listOf(cropBlob(grid, b.minX, b.minY, b.maxX, headMaxY))
        }
        if (bw > bh * 1.55f && bw >= 12) {
            val split = findHorizontalValley(grid, b)
            if (split != null) {
                return listOf(
                    cropBlob(grid, b.minX, b.minY, split - 1, b.maxY),
                    cropBlob(grid, split + 1, b.minY, b.maxX, b.maxY),
                )
            }
        }
        return listOf(b)
    }

    private fun findHorizontalValley(grid: Grid, b: Blob): Int? {
        val bw = b.maxX - b.minX + 1
        val xStart = b.minX + (bw * 0.28f).toInt()
        val xEnd = b.minX + (bw * 0.72f).toInt()
        if (xEnd <= xStart) return null
        var minCol = Int.MAX_VALUE
        var maxCol = 0
        var bestX = -1
        for (x in xStart..xEnd) {
            val count = countSkinColumn(grid, x, b.minY, b.maxY)
            if (count > maxCol) maxCol = count
            if (count < minCol) {
                minCol = count
                bestX = x
            }
        }
        return if (bestX >= 0 && maxCol > 0 && minCol <= maxCol * 0.65f) bestX else null
    }

    private fun countSkinColumn(grid: Grid, x: Int, minY: Int, maxY: Int): Int {
        var count = 0
        for (y in minY..maxY) if (grid.skin[y * grid.w + x]) count++
        return count
    }

    private fun cropBlob(grid: Grid, x0: Int, y0: Int, x1: Int, y1: Int): Blob {
        var minX = x1
        var maxX = x0
        var minY = y1
        var maxY = y0
        var pixels = 0
        for (y in y0..y1) {
            val row = y * grid.w
            for (x in x0..x1) {
                if (!grid.skin[row + x]) continue
                minX = minOf(minX, x)
                maxX = maxOf(maxX, x)
                minY = minOf(minY, y)
                maxY = maxOf(maxY, y)
                pixels++
            }
        }
        return if (pixels == 0) Blob(x0, y0, x1, y1, 0) else Blob(minX, minY, maxX, maxY, pixels)
    }

    private fun findBlobs(grid: Grid): List<Blob> {
        val visited = BooleanArray(grid.w * grid.h)
        val queue = IntArray(grid.w * grid.h)
        val blobs = mutableListOf<Blob>()
        for (i in grid.skin.indices) {
            if (!grid.skin[i] || visited[i]) continue
            blobs += bfsBlob(grid, i, visited, queue)
        }
        return blobs
    }

    private fun bfsBlob(grid: Grid, start: Int, visited: BooleanArray, queue: IntArray): Blob {
        var head = 0
        var tail = 0
        visited[start] = true
        queue[tail++] = start
        var minX = start % grid.w
        var maxX = minX
        var minY = start / grid.w
        var maxY = minY
        while (head < tail) {
            val cur = queue[head++]
            val x = cur % grid.w
            val y = cur / grid.w
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
            tail = enqueueNeighbor(grid, x - 1, y, visited, queue, tail)
            tail = enqueueNeighbor(grid, x + 1, y, visited, queue, tail)
            tail = enqueueNeighbor(grid, x, y - 1, visited, queue, tail)
            tail = enqueueNeighbor(grid, x, y + 1, visited, queue, tail)
        }
        return Blob(minX, minY, maxX, maxY, tail)
    }

    private fun enqueueNeighbor(grid: Grid, x: Int, y: Int, visited: BooleanArray, queue: IntArray, tail: Int): Int {
        if (x !in 0 until grid.w || y !in 0 until grid.h) return tail
        val idx = y * grid.w + x
        if (!grid.skin[idx] || visited[idx]) return tail
        visited[idx] = true
        queue[tail] = idx
        return tail + 1
    }

    private fun scoreBlob(grid: Grid, b: Blob, total: Float, upsideDown: Boolean): DetectedRegion? {
        if (b.pixels <= 0) return null
        val bw = b.maxX - b.minX + 1
        val bh = b.maxY - b.minY + 1
        val area = (bw * bh).toFloat()
        val areaRatio = area / total
        val aspect = bh.toFloat() / bw.toFloat()
        val fill = b.pixels / area
        if (areaRatio !in MIN_AREA_RATIO..MAX_AREA_RATIO || aspect !in 0.75f..1.85f || fill < MIN_FILL) return null
        val padX = (bw / 8).coerceAtLeast(1)
        val padY = (bh / 8).coerceAtLeast(1)
        val stdDev = grid.rectStdDev(b.minX + padX, b.minY + padY, b.maxX + 1 - padX, b.maxY + 1 - padY)
        if (stdDev < MIN_STD_DEV) return null
        val sym = symmetryScore(grid, b, bw, bh)
        val eyeScore = facialStructureScore(grid, b, bw, bh)
        val minEye = if (upsideDown) MIN_EYE_SCORE_FLIPPED else MIN_EYE_SCORE_UPRIGHT
        if (eyeScore < minEye) return null
        val textureScore = ((stdDev - MIN_STD_DEV) / 0.14f).coerceIn(0f, 1f)
        val conf = (0.25f * fill + 0.25f * sym + 0.35f * eyeScore + 0.15f * textureScore).coerceIn(0f, 1f)
        if (conf < MIN_CONFIDENCE) return null
        return buildPaddedRegion(grid, b, bw, bh, upsideDown, conf)
    }

    private fun buildPaddedRegion(
        grid: Grid,
        b: Blob,
        bw: Int,
        bh: Int,
        upsideDown: Boolean,
        conf: Float,
    ): DetectedRegion {
        val rawX = b.minX.toFloat() / grid.w
        val rawY = b.minY.toFloat() / grid.h
        val rawW = bw.toFloat() / grid.w
        val rawH = bh.toFloat() / grid.h
        val padW = rawW * PAD_X_FRAC
        val nx = (rawX - padW).coerceIn(0f, 1f)
        val ny = (rawY - rawH * PAD_TOP_FRAC).coerceIn(0f, 1f)
        val nw = (rawX + rawW + padW - nx).coerceIn(0f, 1f - nx)
        val nh = (rawY + rawH * (1f + PAD_BOTTOM_FRAC) - ny).coerceIn(0f, 1f - ny)
        return if (upsideDown) {
            DetectedRegion((1f - nx - nw).coerceIn(0f, 1f), (1f - ny - nh).coerceIn(0f, 1f), nw, nh, true, conf)
        } else {
            DetectedRegion(nx, ny, nw, nh, false, conf)
        }
    }

    private fun symmetryScore(grid: Grid, b: Blob, bw: Int, bh: Int): Float {
        val half = bw / 2
        if (half <= 0) return 0f
        var diff = 0f
        var count = 0
        for (dy in 0 until bh) {
            val row = (b.minY + dy) * grid.w
            for (dx in 0 until half) {
                diff += abs(grid.luma[row + b.minX + dx] - grid.luma[row + b.maxX - dx])
                count++
            }
        }
        return if (count == 0) 0f else (1f - diff / count).coerceIn(0f, 1f)
    }

    /**
     * Structure faciale par image intégrale (O(1)) :
     * - bande des yeux (22 %..48 %) plus sombre que les joues (50 %..75 %) et le front (6 %..22 %) ;
     * - arête centrale du nez plus claire que les orbites gauche/droite.
     */
    private fun facialStructureScore(grid: Grid, b: Blob, bw: Int, bh: Int): Float {
        val xLeft = b.minX + (bw * 0.16f).toInt()
        val xRight = b.minX + (bw * 0.84f).toInt()
        val yFore0 = b.minY + (bh * 0.06f).toInt()
        val yEye0 = b.minY + (bh * 0.22f).toInt()
        val yEye1 = b.minY + (bh * 0.48f).toInt()
        val yCheek0 = b.minY + (bh * 0.50f).toInt()
        val yCheek1 = b.minY + (bh * 0.75f).toInt()
        val forehead = grid.rectMean(xLeft, yFore0, xRight, yEye0)
        val eyes = grid.rectMean(xLeft, yEye0, xRight, yEye1)
        val cheeks = grid.rectMean(xLeft, yCheek0, xRight, yCheek1)
        val bandDelta = maxOf(cheeks - eyes, (forehead - eyes) * 0.8f).coerceAtLeast(0f)

        val xMidL = b.minX + (bw * 0.42f).toInt()
        val xMidR = b.minX + (bw * 0.58f).toInt()
        val leftEye = grid.rectMean(xLeft, yEye0, xMidL, yEye1)
        val rightEye = grid.rectMean(xMidR, yEye0, xRight, yEye1)
        val noseBridge = grid.rectMean(xMidL, yEye0, xMidR, yEye1)
        val noseDelta = (noseBridge - (leftEye + rightEye) * 0.5f).coerceAtLeast(0f)

        return (bandDelta * 4.2f + noseDelta * 3.0f).coerceIn(0f, 1f)
    }

    private fun nms(regions: List<DetectedRegion>): List<DetectedRegion> {
        val kept = mutableListOf<DetectedRegion>()
        for (r in regions.sortedByDescending { it.confidence }) {
            if (kept.none { overlap(it, r) > OVERLAP_THRESHOLD }) kept += r
        }
        return kept.sortedBy { it.x }
    }

    private fun mergeDetections(upright: List<DetectedRegion>, flipped: List<DetectedRegion>): List<DetectedRegion> {
        val kept = upright.toMutableList()
        for (f in flipped) {
            val hit = kept.indexOfFirst { overlap(it, f) > OVERLAP_THRESHOLD }
            if (hit >= 0) {
                if (f.confidence > kept[hit].confidence + 0.02f) kept[hit] = f
            } else if (kept.none { overlap(it, f) > 0.22f && it.confidence >= f.confidence }) {
                kept += f
            }
        }
        return kept.sortedBy { it.x }
    }

    private fun overlap(a: DetectedRegion, b: DetectedRegion): Float {
        val minArea = minOf(a.w * a.h, b.w * b.h)
        if (minArea <= 0f) return 0f
        val iw = minOf(a.x + a.w, b.x + b.w) - maxOf(a.x, b.x)
        val ih = minOf(a.y + a.h, b.y + b.h) - maxOf(a.y, b.y)
        if (iw <= 0f || ih <= 0f) return 0f
        return ((iw * ih) / minArea).coerceIn(0f, 1f)
    }
}
