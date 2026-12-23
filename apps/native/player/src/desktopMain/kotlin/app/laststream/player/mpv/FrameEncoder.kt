package app.laststream.player.mpv

import app.laststream.player.VideoFrame
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam

/**
 * Redimensionnement (≤ 640 px) et encodage JPEG léger (< 60 Ko, compatible limite 60 000 caractères base64 de `/lt/who-ai`)
 * avec `javax.imageio.ImageIO` du JDK standard (0 octet de dépendance supplémentaire).
 */
internal object FrameEncoder {
    const val AI_MAX_WIDTH = VideoFrame.AI_MAX_WIDTH
    const val AI_MAX_BYTES = VideoFrame.AI_MAX_BYTES
    private val QUALITIES = floatArrayOf(0.75f, 0.62f, 0.48f, 0.35f)

    /** Convertit un tampon RGBX (`ColorType.RGB_888X`, 4 octets/pixel : R, G, B, X) en [VideoFrame] JPEG réduit. */
    fun encodeRgbx(
        rgbx: ByteArray,
        width: Int,
        height: Int,
        maxWidth: Int = AI_MAX_WIDTH,
        maxBytes: Int = AI_MAX_BYTES,
    ): VideoFrame? = encodePacked4(rgbx, width, height, bgrOrder = false, maxWidth = maxWidth, maxBytes = maxBytes)

    /** Convertit un tampon BGRA (`ColorType.BGRA_8888`, 4 octets/pixel : B, G, R, A) en [VideoFrame] JPEG réduit. */
    fun encodeBgra(
        bgra: ByteArray,
        width: Int,
        height: Int,
        maxWidth: Int = AI_MAX_WIDTH,
        maxBytes: Int = AI_MAX_BYTES,
    ): VideoFrame? = encodePacked4(bgra, width, height, bgrOrder = true, maxWidth = maxWidth, maxBytes = maxBytes)

    private fun encodePacked4(
        data: ByteArray,
        width: Int,
        height: Int,
        bgrOrder: Boolean,
        maxWidth: Int,
        maxBytes: Int,
    ): VideoFrame? {
        if (width <= 0 || height <= 0 || data.size < width * height * 4) return null
        val img = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        val pixels = IntArray(width * height)
        for (i in pixels.indices) {
            val o = i * 4
            val c0 = data[o].toInt() and 0xFF
            val g = data[o + 1].toInt() and 0xFF
            val c2 = data[o + 2].toInt() and 0xFF
            val r = if (bgrOrder) c2 else c0
            val b = if (bgrOrder) c0 else c2
            pixels[i] = (r shl 16) or (g shl 8) or b
        }
        img.setRGB(0, 0, width, height, pixels, 0, width)
        return encodeImage(img, maxWidth, maxBytes)
    }

    /** Réduit [src] à [maxWidth] pixels de large au plus et compresse en JPEG sous [maxBytes]. */
    fun encodeImage(
        src: BufferedImage,
        maxWidth: Int = AI_MAX_WIDTH,
        maxBytes: Int = AI_MAX_BYTES,
    ): VideoFrame {
        var scaled = scaleDown(src, maxWidth.coerceAtLeast(1))
        var bytes = compressUnderBudget(scaled, maxBytes)
        if (bytes.size > maxBytes && scaled.width > 320) {
            scaled = scaleDown(scaled, (scaled.width * 3) / 4)
            bytes = compressUnderBudget(scaled, maxBytes)
        }
        return VideoFrame(scaled.width, scaled.height, bytes)
    }

    private fun compressUnderBudget(img: BufferedImage, maxBytes: Int): ByteArray {
        var bytes = ByteArray(0)
        for (q in QUALITIES) {
            bytes = compressJpeg(img, q)
            if (bytes.size <= maxBytes) break
        }
        return bytes
    }

    internal fun scaleDown(src: BufferedImage, maxWidth: Int): BufferedImage {
        if (src.width <= maxWidth && src.type == BufferedImage.TYPE_INT_RGB) return src
        val w = minOf(src.width, maxWidth).coerceAtLeast(1)
        val h = ((src.height.toLong() * w) / src.width.coerceAtLeast(1)).toInt().coerceAtLeast(1)
        val dst = BufferedImage(w, h, BufferedImage.TYPE_INT_RGB)
        val g = dst.createGraphics()
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            g.drawImage(src, 0, 0, w, h, null)
        } finally {
            g.dispose()
        }
        return dst
    }

    private fun compressJpeg(img: BufferedImage, quality: Float): ByteArray {
        val out = ByteArrayOutputStream()
        val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
        try {
            val param = writer.defaultWriteParam.apply {
                compressionMode = ImageWriteParam.MODE_EXPLICIT
                compressionQuality = quality
            }
            ImageIO.createImageOutputStream(out).use { ios ->
                writer.output = ios
                writer.write(null, IIOImage(img, null, null), param)
            }
        } finally {
            writer.dispose()
        }
        return out.toByteArray()
    }
}
