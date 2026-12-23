package app.laststream.core.faces

import app.laststream.core.data.CharNets
import app.laststream.core.data.NetOutput
import app.laststream.core.model.faces.CharModel
import kotlin.math.max
import kotlin.math.min

// Faux réseaux des personnages : comme pour les visages, une « tête » est un carré de couleur vive sur fond gris ; le
// faux détecteur les retrouve, la fausse empreinte DINOv2 est la teinte du centre de l'image donnée.

/** Groupes de cases vives voisines (grille de [step] pixels) d'une image carrée de [size] : boîtes en pixels (x, y, w, h). */
internal fun blobs(size: Int, step: Int, sat: (Int, Int) -> Boolean): List<FloatArray> {
    val cells = size / step
    val seen = BooleanArray(cells * cells)
    val out = mutableListOf<FloatArray>()
    for (cy in 0 until cells) for (cx in 0 until cells) {
        if (seen[cy * cells + cx] || !sat(cx * step + 1, cy * step + 1)) continue
        val box = intArrayOf(cx, cy, cx, cy)
        val stack = ArrayDeque(listOf(cx to cy))
        seen[cy * cells + cx] = true
        while (stack.isNotEmpty()) {
            val (x, y) = stack.removeLast()
            box[0] = min(box[0], x); box[1] = min(box[1], y); box[2] = max(box[2], x); box[3] = max(box[3], y)
            for ((dx, dy) in listOf(1 to 0, -1 to 0, 0 to 1, 0 to -1)) {
                val nx = x + dx
                val ny = y + dy
                if (nx !in 0 until cells || ny !in 0 until cells || seen[ny * cells + nx] || !sat(nx * step + 1, ny * step + 1)) continue
                seen[ny * cells + nx] = true
                stack.addLast(nx to ny)
            }
        }
        out += floatArrayOf(box[0] * step.toFloat(), box[1] * step.toFloat(), (box[2] - box[0] + 1f) * step, (box[3] - box[1] + 1f) * step)
    }
    return out
}

/** Faux DINOv2 + détecteur de têtes. */
class FakeCharNets : CharNets {
    var embeds = 0
    var heads = 0

    override fun embed(input: FloatArray): NetOutput {
        embeds++
        val s = CharModel.EMB_SIZE
        val n = s * s
        val at = (s / 2) * s + s / 2
        val mean = floatArrayOf(0.485f, 0.456f, 0.406f)
        val std = floatArrayOf(0.229f, 0.224f, 0.225f)
        val (r, g, b) = (0 until 3).map { c -> (input[c * n + at] * std[c] + mean[c]) * 255f }
        val hidden = FloatArray(2 * CharModel.HIDDEN)
        val k = if (saturated(r, g, b)) bucket(r, g, b) else 100
        hidden[k] = 1f
        hidden[CharModel.HIDDEN + k] = 1f
        if (k < 12) hidden[(k + 1) % 12] = 0.2f
        return NetOutput(hidden, listOf(1, 2, CharModel.HIDDEN))
    }

    override fun heads(input: FloatArray): NetOutput {
        heads++
        val s = CharModel.HEAD_SIZE
        val n = s * s
        val boxes = blobs(s, 4) { x, y -> saturated(input[y * s + x] * 255f, input[n + y * s + x] * 255f, input[2 * n + y * s + x] * 255f) }
            .filter { it[2] >= 8 }
        val count = boxes.size
        val out = FloatArray(5 * count)
        boxes.forEachIndexed { i, (x, y, w, h) ->
            out[i] = x + w / 2; out[count + i] = y + h / 2; out[2 * count + i] = w; out[3 * count + i] = h; out[4 * count + i] = 0.9f
        }
        return NetOutput(out, listOf(1, 5, count))
    }

    override fun close() {}
}
