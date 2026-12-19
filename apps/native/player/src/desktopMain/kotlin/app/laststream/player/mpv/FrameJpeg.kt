package app.laststream.player.mpv

import app.laststream.player.VideoFrame as PlayerFrame
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import org.jetbrains.skia.Rect
import org.jetbrains.skia.Surface
import kotlin.math.max

/** Capture du lecteur bureau (JPEG ou PNG de mpv) mise à la taille voulue par Skia, rendue en JPEG. */
internal object FrameJpeg {
    private const val QUALITY = 85

    /** Taille réduite à [maxWidth] de large au plus (jamais agrandie), proportions gardées. */
    fun size(width: Int, height: Int, maxWidth: Int): Pair<Int, Int> {
        if (width <= 0 || height <= 0) return 0 to 0
        if (width <= maxWidth) return width to height
        return maxWidth to max(1, (height.toLong() * maxWidth / width).toInt())
    }

    fun scaled(encoded: ByteArray, maxWidth: Int): PlayerFrame? {
        val img = Image.makeFromEncoded(encoded)
        try {
            val (w, h) = size(img.width, img.height, maxWidth)
            if (w == 0) return null
            val out = if (w == img.width) img else Surface.makeRasterN32Premul(w, h).use { surface ->
                surface.canvas.drawImageRect(img, Rect.makeWH(w.toFloat(), h.toFloat()))
                surface.makeImageSnapshot()
            }
            try {
                val data = out.encodeToData(EncodedImageFormat.JPEG, QUALITY) ?: return null
                return PlayerFrame(w, h, data.bytes)
            } finally {
                if (out !== img) out.close()
            }
        } finally {
            img.close()
        }
    }
}
