package app.laststream.player

import java.awt.image.BufferedImage
import kotlin.math.abs

/**
 * Détecteur de visages léger pur Kotlin pour le bureau (0 dépendance native) :
 * - réduction sur une grille ≤ 160 px de large ;
 * - segmentation peau en espace YCbCr ;
 * - composantes connexes filtrées par aire, ratio visage et densité ;
 * - score de symétrie horizontale et contraste bande des yeux évalué à 0° et 180° (têtes à l'envers).
 */
internal object SkinFaceDetector {
    private const val GRID_MAX_W = 160
    private const val MAX_FACES = 8
    private const val MIN_AREA_RATIO = 0.008f
    private const val MAX_AREA_RATIO = 0.65f
    private const val MIN_FILL = 0.28f
    private const val OVERLAP_THRESHOLD = 0.5f

    private class Grid(val w: Int, val h: Int, val luma: FloatArray, val skin: BooleanArray)
    private class Blob(val minX: Int, val minY: Int, val maxX: Int, val maxY: Int, val pixels: Int)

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
        val skin = BooleanArray(w * h)
        for (gy in 0 until h) {
            val sy = (gy * src.height) / h
            val srcY = if (rotated180) src.height - 1 - sy else sy
            for (gx in 0 until w) {
                val sx = (gx * src.width) / w
                val srcX = if (rotated180) src.width - 1 - sx else sx
                val rgb = src.getRGB(srcX, srcY)
                val r = (rgb shr 16) and 0xFF
                val g = (rgb shr 8) and 0xFF
                val b = rgb and 0xFF
                val idx = gy * w + gx
                val y = 0.299f * r + 0.587f * g + 0.114f * b
                luma[idx] = y / 255f
                skin[idx] = isSkinYCbCr(r, g, b, y)
            }
        }
        return Grid(w, h, luma, skin)
    }

    internal fun isSkinYCbCr(r: Int, g: Int, b: Int, y: Float): Boolean {
        if (y <= 45f) return false
        val cb = 128f - 0.168736f * r - 0.331264f * g + 0.5f * b
        val cr = 128f + 0.5f * r - 0.418688f * g - 0.081312f * b
        return cb in 77f..127f && cr in 133f..173f
    }

    private fun detectOnGrid(grid: Grid, upsideDown: Boolean): List<DetectedRegion> {
        val blobs = findBlobs(grid)
        val total = (grid.w * grid.h).toFloat()
        val out = mutableListOf<DetectedRegion>()
        for (blob in blobs) {
            val region = scoreBlob(grid, blob, total, upsideDown)
            if (region != null) out += region
        }
        return out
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
        val bw = b.maxX - b.minX + 1
        val bh = b.maxY - b.minY + 1
        val area = (bw * bh).toFloat()
        val areaRatio = area / total
        val aspect = bh.toFloat() / bw.toFloat()
        val fill = b.pixels / area
        if (areaRatio !in MIN_AREA_RATIO..MAX_AREA_RATIO || aspect !in 0.7f..2.2f || fill < MIN_FILL) return null
        val sym = symmetryScore(grid, b, bw, bh)
        val eyeContrast = eyeBandScore(grid, b, bw, bh)
        val conf = (0.35f * fill + 0.35f * sym + 0.30f * eyeContrast).coerceIn(0f, 1f)
        if (conf < 0.32f) return null
        val nx = b.minX.toFloat() / grid.w
        val ny = b.minY.toFloat() / grid.h
        val nw = bw.toFloat() / grid.w
        val nh = bh.toFloat() / grid.h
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

    /** Les yeux se situent dans la bande supérieure (20 %..48 % de la hauteur), plus sombre que les joues (50 %..75 %). */
    private fun eyeBandScore(grid: Grid, b: Blob, bw: Int, bh: Int): Float {
        val eyeMean = bandLuma(grid, b, bw, (bh * 0.20f).toInt(), (bh * 0.48f).toInt())
        val cheekMean = bandLuma(grid, b, bw, (bh * 0.50f).toInt(), (bh * 0.75f).toInt())
        val delta = (cheekMean - eyeMean).coerceAtLeast(0f)
        return (0.4f + delta * 3f).coerceIn(0f, 1f)
    }

    private fun bandLuma(grid: Grid, b: Blob, bw: Int, y0: Int, y1: Int): Float {
        if (y1 <= y0) return 0.5f
        var sum = 0f
        var n = 0
        val xStart = b.minX + bw / 6
        val xEnd = b.maxX - bw / 6
        for (dy in y0 until y1) {
            val row = (b.minY + dy) * grid.w
            for (x in xStart..xEnd) {
                sum += grid.luma[row + x]
                n++
            }
        }
        return if (n == 0) 0.5f else sum / n
    }

    private fun mergeDetections(upright: List<DetectedRegion>, flipped: List<DetectedRegion>): List<DetectedRegion> {
        val kept = upright.toMutableList()
        for (f in flipped) {
            val hit = kept.indexOfFirst { overlap(it, f) > OVERLAP_THRESHOLD }
            if (hit < 0) kept += f
            else if (f.confidence > kept[hit].confidence + 0.02f) kept[hit] = f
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
