package app.laststream.core.model.faces

import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/** Image en mémoire : pixels 0xAARRGGBB ligne par ligne (l'alpha est ignoré). */
class Pixels(val width: Int, val height: Int, val argb: IntArray) {
    init {
        require(width >= 0 && height >= 0 && argb.size == width * height) { "taille d'image incohérente" }
    }

    operator fun get(x: Int, y: Int): Int = argb[y * width + x]

    companion object {
        fun filled(width: Int, height: Int, color: Int) = Pixels(width, height, IntArray(width * height) { color })
    }
}

private fun r(c: Int) = (c shr 16) and 0xFF
private fun g(c: Int) = (c shr 8) and 0xFF
private fun b(c: Int) = c and 0xFF
private fun rgb(r: Int, g: Int, b: Int) = (0xFF shl 24) or (r shl 16) or (g shl 8) or b

/**
 * Préparation des images pour les réseaux (web : faces/levels.ts, sface.ts, charModel.ts) : niveaux des scènes sombres,
 * recadrage, miroir, demi-tour, mise à l'échelle avec bandes, alignement du visage, tenseurs NCHW. Pur.
 */
object FacePixels {
    /**
     * Remise à niveau de la luminosité avant la détection (web : `autoLevels`) : niveaux étirés entre le 1er et le 99e
     * centile, puis courbe gamma qui ramène le gris moyen vers le milieu. Sans effet sur une image presque uniforme.
     */
    fun autoLevels(src: Pixels): Pixels {
        val hist = IntArray(256)
        var n = 0
        var i = 0
        while (i < src.argb.size) {
            val c = src.argb[i]
            hist[(r(c) * 77 + g(c) * 150 + b(c) * 29) shr 8]++
            n++
            i += 4
        }
        if (n == 0) return src
        var lo = 0
        var acc = 0
        while (lo < 255) { acc += hist[lo]; if (acc > n * 0.01) break; lo++ }
        var hi = 255
        acc = 0
        while (hi > 0) { acc += hist[hi]; if (acc > n * 0.01) break; hi-- }
        if (hi - lo < 10) return src
        var mean = 0.0
        for (level in 0..255) mean += level.toDouble() * hist[level]
        mean /= n
        val mid = ((mean - lo) / (hi - lo)).coerceIn(0.05, 0.95)
        val gamma = ln(0.45) / ln(mid)
        val lut = IntArray(256) { v -> (255 * ((v - lo).toDouble() / (hi - lo)).coerceIn(0.0, 1.0).pow(gamma)).roundToInt() }
        return Pixels(src.width, src.height, IntArray(src.argb.size) { k -> val c = src.argb[k]; rgb(lut[r(c)], lut[g(c)], lut[b(c)]) })
    }

    /** Morceau [x, y, w, h] de l'image, rogné aux bords. */
    fun crop(src: Pixels, x: Int, y: Int, w: Int, h: Int): Pixels {
        val x0 = x.coerceIn(0, src.width)
        val y0 = y.coerceIn(0, src.height)
        val cw = w.coerceIn(0, src.width - x0)
        val ch = h.coerceIn(0, src.height - y0)
        return Pixels(cw, ch, IntArray(cw * ch) { k -> src[x0 + k % cw, y0 + k / cw] })
    }

    /** Reflet gauche-droite. */
    fun mirror(src: Pixels): Pixels = Pixels(src.width, src.height, IntArray(src.argb.size) { k -> src[src.width - 1 - k % src.width, k / src.width] })

    /** Demi-tour (tête à l'envers). */
    fun rotate180(src: Pixels): Pixels = Pixels(src.width, src.height, IntArray(src.argb.size) { k -> src.argb[src.argb.size - 1 - k] })

    /** Image réduite (ou agrandie) à [w] × [h], interpolation bilinéaire. */
    fun resize(src: Pixels, w: Int, h: Int): Pixels {
        if (w == src.width && h == src.height) return src
        val sx = src.width.toFloat() / max(1, w)
        val sy = src.height.toFloat() / max(1, h)
        return Pixels(w, h, IntArray(w * h) { k -> sample(src, (k % w + 0.5f) * sx - 0.5f, (k / w + 0.5f) * sy - 0.5f) })
    }

    /** Image ramenée à [maxWidth] de large au plus (jamais agrandie), proportions gardées. */
    fun limitWidth(src: Pixels, maxWidth: Int): Pixels {
        if (src.width <= maxWidth || src.width == 0) return src
        val h = max(1, (src.height.toLong() * maxWidth / src.width).toInt())
        return resize(src, maxWidth, h)
    }

    /**
     * Image posée dans un carré de [size] pixels, grand côté à la taille du carré, bandes noires à droite et en bas
     * (entrée du détecteur). Renvoie aussi l'échelle appliquée, pour ramener les cadres dans l'image d'origine.
     */
    fun letterbox(src: Pixels, size: Int): Pair<Pixels, Float> {
        val scale = size.toFloat() / max(1, max(src.width, src.height))
        val w = (src.width * scale).roundToInt().coerceIn(1, size)
        val h = (src.height * scale).roundToInt().coerceIn(1, size)
        val small = resize(src, w, h)
        val out = IntArray(size * size) { rgb(0, 0, 0) }
        for (y in 0 until h) small.argb.copyInto(out, y * size, y * w, y * w + w)
        return Pixels(size, size, out) to scale
    }

    /**
     * Visage aligné de [size] pixels : la similitude envoie les repères du visage sur ceux du modèle ([FaceGeometry.TEMPLATE_112]),
     * chaque pixel de sortie est lu dans l'image par la transformation réciproque (comme `ctx.transform` du web).
     */
    fun aligned(src: Pixels, landmarks: List<FacePoint>, size: Int = 112): Pixels {
        val inv = FaceGeometry.similarity(landmarks, FaceGeometry.TEMPLATE_112).inverse()
        return Pixels(size, size, IntArray(size * size) { k ->
            val p = inv.apply(FacePoint(k % size + 0.5f, k / size + 0.5f))
            sample(src, p.x - 0.5f, p.y - 0.5f)
        })
    }

    private fun outside(src: Pixels, x: Float, y: Float): Boolean =
        src.width == 0 || src.height == 0 || x < -1 || y < -1 || x > src.width || y > src.height

    /** Lecture bilinéaire en (x, y), noir hors de l'image. */
    private fun sample(src: Pixels, x: Float, y: Float): Int {
        if (outside(src, x, y)) return rgb(0, 0, 0)
        val x0 = floor(x).toInt()
        val y0 = floor(y).toInt()
        val fx = x - x0
        val fy = y - y0
        fun at(px: Int, py: Int) = src[px.coerceIn(0, src.width - 1), py.coerceIn(0, src.height - 1)]
        val c00 = at(x0, y0)
        val c10 = at(x0 + 1, y0)
        val c01 = at(x0, y0 + 1)
        val c11 = at(x0 + 1, y0 + 1)
        fun mix(ch: (Int) -> Int): Int {
            val top = ch(c00) + (ch(c10) - ch(c00)) * fx
            val bot = ch(c01) + (ch(c11) - ch(c01)) * fx
            return (top + (bot - top) * fy).roundToInt().coerceIn(0, 255)
        }
        return rgb(mix(::r), mix(::g), mix(::b))
    }

    /** Tenseur [3, h, w] BGR de 0 à 255, plans séparés (comme `cv.dnn.blobFromImage` d'OpenCV) : entrée de YuNet et SFace. */
    fun bgrPlanes(src: Pixels): FloatArray {
        val n = src.argb.size
        val out = FloatArray(3 * n)
        for (i in 0 until n) {
            val c = src.argb[i]
            out[i] = b(c).toFloat()
            out[n + i] = g(c).toFloat()
            out[2 * n + i] = r(c).toFloat()
        }
        return out
    }

    /** Luminance moyenne (0 à 255) : image presque noire (fondu, générique) à ne pas analyser. */
    fun meanLuma(src: Pixels): Float {
        if (src.argb.isEmpty()) return 0f
        var s = 0L
        for (c in src.argb) s += (r(c) * 77 + g(c) * 150 + b(c) * 29) shr 8
        return s.toFloat() / src.argb.size
    }

    /** Côté du plus petit carré qui contient le cadre, borné à l'image (recadrage des têtes). */
    fun cropBox(src: Pixels, box: FaceBox): Pixels =
        crop(src, box.x.toInt(), box.y.toInt(), min(src.width, (box.right + 0.999f).toInt()) - box.x.toInt(), min(src.height, (box.bottom + 0.999f).toInt()) - box.y.toInt())
}
