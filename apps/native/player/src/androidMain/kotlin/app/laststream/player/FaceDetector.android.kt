package app.laststream.player

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.PointF
import android.media.FaceDetector as AndroidSdkFaceDetector
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

actual fun createFaceDetector(): FaceDetector = AndroidFaceDetector

actual fun createFaceRecognizer(): FaceRecognizer = NoopFaceRecognizer

private object NoopFaceRecognizer : FaceRecognizer {
    override suspend fun identify(
        frame: VideoFrame,
        faces: List<DetectedRegion>,
        cast: List<CastPortraitRef>,
    ): List<FaceRecognitionMatch> = emptyList()
}

/**
 * Détecteur natif Android (`android.media.FaceDetector`, intégré au SDK, 0 octet ajouté) :
 * détecte à 0° et à 180° (têtes à l'envers, parité PR #424) hors du fil principal.
 */
private object AndroidFaceDetector : FaceDetector {
    private const val MAX_FACES = 8
    private const val OVERLAP_THRESHOLD = 0.5f

    override suspend fun detect(frame: VideoFrame): List<DetectedRegion> = withContext(Dispatchers.Default) {
        if (frame.jpeg.isEmpty()) return@withContext emptyList()
        val opts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.RGB_565 }
        val decoded = BitmapFactory.decodeByteArray(frame.jpeg, 0, frame.jpeg.size, opts) ?: return@withContext emptyList()
        val uprightBmp = ensureEvenRgb565(decoded)
        if (uprightBmp !== decoded) decoded.recycle()
        val rotatedBmp = rotate180(uprightBmp)
        try {
            val upright = detectIn(uprightBmp, upsideDown = false)
            val flipped = detectIn(rotatedBmp, upsideDown = true)
            merge(upright, flipped)
        } finally {
            rotatedBmp.recycle()
            uprightBmp.recycle()
        }
    }

    private fun ensureEvenRgb565(src: Bitmap): Bitmap {
        val w = src.width and 1.inv()
        if (w <= 0) return src
        if (src.config == Bitmap.Config.RGB_565 && w == src.width) return src
        val cropped = if (w == src.width) src else Bitmap.createBitmap(src, 0, 0, w, src.height)
        if (cropped.config == Bitmap.Config.RGB_565) return cropped
        return cropped.copy(Bitmap.Config.RGB_565, false).also { if (cropped !== src) cropped.recycle() }
    }

    private fun rotate180(src: Bitmap): Bitmap {
        val m = Matrix().apply { postRotate(180f) }
        return Bitmap.createBitmap(src, 0, 0, src.width, src.height, m, false)
    }

    private fun detectIn(bmp: Bitmap, upsideDown: Boolean): List<DetectedRegion> {
        val w = bmp.width
        val h = bmp.height
        if (w < 2 || h < 2) return emptyList()
        val faces = arrayOfNulls<AndroidSdkFaceDetector.Face>(MAX_FACES)
        val count = AndroidSdkFaceDetector(w, h, MAX_FACES).findFaces(bmp, faces)
        val out = ArrayList<DetectedRegion>(count)
        val mid = PointF()
        for (i in 0 until count) {
            val f = faces[i] ?: continue
            f.getMidPoint(mid)
            val halfW = f.eyesDistance() * 1.15f
            val halfH = f.eyesDistance() * 1.45f
            val nx = ((mid.x - halfW) / w).coerceIn(0f, 1f)
            val ny = ((mid.y - halfH * 0.85f) / h).coerceIn(0f, 1f)
            val nw = ((halfW * 2f) / w).coerceIn(0f, 1f - nx)
            val nh = ((halfH * 2f) / h).coerceIn(0f, 1f - ny)
            val conf = f.confidence().coerceIn(0f, 1f)
            out += if (upsideDown) {
                DetectedRegion((1f - nx - nw).coerceIn(0f, 1f), (1f - ny - nh).coerceIn(0f, 1f), nw, nh, true, conf)
            } else {
                DetectedRegion(nx, ny, nw, nh, false, conf)
            }
        }
        return out
    }

    private fun merge(upright: List<DetectedRegion>, flipped: List<DetectedRegion>): List<DetectedRegion> {
        val kept = upright.toMutableList()
        for (f in flipped) {
            val hit = kept.indexOfFirst { overlap(it, f) > OVERLAP_THRESHOLD }
            if (hit < 0) kept += f
            else if (f.confidence > kept[hit].confidence) kept[hit] = f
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
