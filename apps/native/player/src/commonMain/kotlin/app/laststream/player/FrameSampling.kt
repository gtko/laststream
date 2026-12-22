package app.laststream.player

/** Zone d'une surface, en pixels (bords droit et bas exclus). */
data class FrameArea(val left: Int, val top: Int, val right: Int, val bottom: Int)

/** Réduction de l'image affichée pour l'analyse sur l'appareil ([PlayerEngine.sampleFrame]) : calculs purs. */
object FrameSampling {
    private const val STEPS = 3

    /** Image `RGBX` de [width] × [height] réduite à un carré de [size] pixels ARVB (9 points par pixel) ; null si illisible. */
    fun fromRgbx(rgbx: ByteArray, width: Int, height: Int, size: Int): IntArray? {
        if (width <= 0 || height <= 0 || size <= 0 || rgbx.size.toLong() < 4L * width * height) return null
        val cells = size * STEPS
        val xs = IntArray(cells) { (((it + 0.5) * width) / cells).toInt() * 4 }
        val ys = IntArray(cells) { (((it + 0.5) * height) / cells).toInt() }
        return IntArray(size * size) { i ->
            var r = 0
            var g = 0
            var b = 0
            for (dy in 0 until STEPS) {
                val row = ys[i / size * STEPS + dy] * width * 4
                for (dx in 0 until STEPS) {
                    val at = row + xs[i % size * STEPS + dx]
                    r += rgbx[at].toInt() and 0xFF
                    g += rgbx[at + 1].toInt() and 0xFF
                    b += rgbx[at + 2].toInt() and 0xFF
                }
            }
            val n = STEPS * STEPS
            (0xFF shl 24) or (r / n shl 16) or (g / n shl 8) or (b / n)
        }
    }

    /** Zone de la surface occupée par la vidéo (sans ses bandes noires) ; toute la surface si sa taille est inconnue. */
    fun videoArea(surfaceWidth: Int, surfaceHeight: Int, videoWidth: Int, videoHeight: Int): FrameArea? {
        if (surfaceWidth <= 0 || surfaceHeight <= 0) return null
        if (videoWidth <= 0 || videoHeight <= 0) return FrameArea(0, 0, surfaceWidth, surfaceHeight)
        val scale = minOf(surfaceWidth.toDouble() / videoWidth, surfaceHeight.toDouble() / videoHeight)
        val w = (videoWidth * scale).toInt().coerceIn(1, surfaceWidth)
        val h = (videoHeight * scale).toInt().coerceIn(1, surfaceHeight)
        val left = (surfaceWidth - w) / 2
        val top = (surfaceHeight - h) / 2
        return FrameArea(left, top, left + w, top + h)
    }
}
