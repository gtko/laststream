package app.laststream.player

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.Collections
import javax.imageio.ImageIO
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Reconnaissance faciale locale sur bureau (parité du mini-modèle de `apps/web/src/faces/recognize.ts`) :
 * compare les visages détectés par [PicoFaceDetector] dans l'image en pause aux portraits TMDB du casting
 * via une empreinte locale invariante à l'éclairage (gamma + normalisation par bloc + LBP uniforme 4×4 + HOG 4×4,
 * moyennée avec son reflet horizontal). Aucune donnée ne quitte l'appareil ; cache mémoire des empreintes de portraits.
 */
internal class LocalFaceRecognizer(
    private val fetchBytes: (String) -> ByteArray? = ::downloadPortrait,
) : FaceRecognizer {

    private val portraitCache: MutableMap<String, FloatArray> =
        Collections.synchronizedMap(object : LinkedHashMap<String, FloatArray>(64, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, FloatArray>?): Boolean = size > MAX_CACHE
        })

    override suspend fun identify(
        frame: VideoFrame,
        faces: List<DetectedRegion>,
        cast: List<CastPortraitRef>,
    ): List<FaceRecognitionMatch> {
        if (frame.jpeg.size < 64 || faces.isEmpty() || cast.isEmpty()) return emptyList()
        return withContext(Dispatchers.IO) {
            val img = runCatching { ImageIO.read(ByteArrayInputStream(frame.jpeg)) }.getOrNull() ?: return@withContext emptyList()
            val refs = loadCastEmbeddings(cast.take(MAX_CAST))
            if (refs.isEmpty()) return@withContext emptyList()
            val queryVecs = faces.map { f -> extractEmbedding(img, f) }
            matchFaces(queryVecs, refs)
        }
    }

    private suspend fun loadCastEmbeddings(cast: List<CastPortraitRef>): List<Pair<CastPortraitRef, FloatArray>> =
        coroutineScope {
            cast.filter { it.photoUrl.isNotBlank() }.map { member ->
                async(Dispatchers.IO) {
                    val vec = embeddingForPortrait(member.photoUrl) ?: return@async null
                    member to vec
                }
            }.awaitAll().filterNotNull()
        }

    private fun embeddingForPortrait(url: String): FloatArray? {
        portraitCache[url]?.let { return it }
        val bytes = runCatching { fetchBytes(url) }.getOrNull() ?: return null
        val img = runCatching { ImageIO.read(ByteArrayInputStream(bytes)) }.getOrNull() ?: return null
        val box = PicoFaceDetector.detect(img).maxByOrNull { it.w * it.h }
            ?: DetectedRegion(0.15f, 0.08f, 0.70f, 0.70f, upsideDown = false, confidence = 0.5f)
        val vec = extractEmbedding(img, box)
        portraitCache[url] = vec
        return vec
    }

    internal companion object {
        private const val PATCH = 64
        private const val GRID = 4
        private const val CELL = PATCH / GRID
        private const val LBP_BINS = 16
        private const val HOG_BINS = 8
        private const val DIM = GRID * GRID * (LBP_BINS + HOG_BINS)
        private const val MAX_CAST = 20
        private const val MAX_CACHE = 240
        private const val CONNECT_TIMEOUT_MS = 2_500
        private const val READ_TIMEOUT_MS = 3_000
        internal const val MIN_SIMILARITY = 0.78f
        internal const val HIGH_SIMILARITY = 0.88f
        internal const val MIN_MARGIN = 0.06f
        internal const val MIN_CENTERED_SIM = 0.38f
        internal const val MIN_CENTERED_MARGIN = 0.12f

        /** Extrait l'empreinte L2-normalisée d'un visage (moyenne avec son reflet horizontal). */
        internal fun extractEmbedding(img: BufferedImage, region: DetectedRegion): FloatArray {
            val patch = sampleFacePatch(img, region)
            normalizePatch(patch)
            val a = computeDescriptor(patch, mirror = false)
            val b = computeDescriptor(patch, mirror = true)
            val out = FloatArray(DIM) { i -> a[i] + b[i] }
            l2Normalize(out)
            return out
        }

        /** Associe au mieux chaque visage à un acteur distinct du casting (affectation gloutonne 1-à-1). */
        internal fun matchFaces(
            queries: List<FloatArray>,
            refs: List<Pair<CastPortraitRef, FloatArray>>,
        ): List<FaceRecognitionMatch> {
            if (queries.isEmpty() || refs.isEmpty()) return emptyList()
            val mean = if (refs.size >= 3) meanVector(refs.map { it.second }) else null
            val centeredRefs = mean?.let { m -> refs.map { (_, v) -> centerVector(v, m) } }
            val proposals = queries.indices.mapNotNull { fi -> bestMatchFor(fi, queries[fi], refs, mean, centeredRefs) }
                .sortedByDescending { it.third }
            val usedFaces = HashSet<Int>()
            val usedCast = HashSet<Int>()
            val out = mutableListOf<FaceRecognitionMatch>()
            for ((fi, ri, sim) in proposals) {
                if (!usedFaces.add(fi) || !usedCast.add(ri)) continue
                val member = refs[ri].first
                val likeness = (sim * 100f).roundToInt().coerceIn(50, 99)
                out += FaceRecognitionMatch(fi, member.id, member.name, member.role, member.photoUrl, likeness)
            }
            return out
        }

        private fun bestMatchFor(
            faceIndex: Int,
            query: FloatArray,
            refs: List<Pair<CastPortraitRef, FloatArray>>,
            mean: FloatArray?,
            centeredRefs: List<FloatArray>?,
        ): Triple<Int, Int, Float>? {
            val qCentered = mean?.let { centerVector(query, it) }
            var bestIdx = -1
            var bestScore = -2f
            var secondScore = -2f
            var bestRaw = -1f
            for (ri in refs.indices) {
                val raw = dot(query, refs[ri].second)
                val score = if (qCentered != null && centeredRefs != null) dot(qCentered, centeredRefs[ri]) else raw
                if (score > bestScore) {
                    secondScore = bestScore
                    bestScore = score
                    bestIdx = ri
                    bestRaw = raw
                } else if (score > secondScore) {
                    secondScore = score
                }
            }
            val margin = if (secondScore > -2f) bestScore - secondScore else 1f
            val accepted = isAccepted(bestIdx, bestRaw, bestScore, margin, centered = mean != null)
            return if (accepted) Triple(faceIndex, bestIdx, bestRaw) else null
        }

        private fun isAccepted(
            bestIdx: Int,
            bestRaw: Float,
            bestScore: Float,
            margin: Float,
            centered: Boolean,
        ): Boolean {
            if (bestIdx < 0 || bestRaw < MIN_SIMILARITY) return false
            if (!centered) return margin >= MIN_MARGIN || bestRaw >= HIGH_SIMILARITY
            return bestScore >= MIN_CENTERED_SIM && (margin >= MIN_CENTERED_MARGIN || bestRaw >= HIGH_SIMILARITY)
        }

        private fun meanVector(vectors: List<FloatArray>): FloatArray {
            val dim = vectors.first().size
            val mean = FloatArray(dim)
            for (v in vectors) {
                for (i in 0 until dim) mean[i] += v[i]
            }
            val inv = 1f / vectors.size
            for (i in 0 until dim) mean[i] *= inv
            return mean
        }

        private fun centerVector(v: FloatArray, mean: FloatArray): FloatArray {
            val out = FloatArray(v.size) { i -> v[i] - mean[i] }
            l2Normalize(out)
            return out
        }

        internal fun dot(a: FloatArray, b: FloatArray): Float {
            var s = 0f
            for (i in a.indices) s += a[i] * b[i]
            return s
        }

        private fun sampleFacePatch(img: BufferedImage, r: DetectedRegion): FloatArray {
            val iw = img.width
            val ih = img.height
            // Recadrage intérieur serré pour exclure l'arrière-plan et les bordures.
            val x0 = ((r.x + r.w * 0.08f) * iw).coerceIn(0f, (iw - 1).toFloat())
            val y0 = ((r.y + r.h * 0.06f) * ih).coerceIn(0f, (ih - 1).toFloat())
            val cw = (r.w * 0.84f * iw).coerceAtLeast(2f)
            val ch = (r.h * 0.88f * ih).coerceAtLeast(2f)
            val patch = FloatArray(PATCH * PATCH)
            for (py in 0 until PATCH) {
                val fy = if (r.upsideDown) 1f - (py + 0.5f) / PATCH else (py + 0.5f) / PATCH
                val sy = (y0 + fy * ch).toInt().coerceIn(0, ih - 1)
                for (px in 0 until PATCH) {
                    val fx = if (r.upsideDown) 1f - (px + 0.5f) / PATCH else (px + 0.5f) / PATCH
                    val sx = (x0 + fx * cw).toInt().coerceIn(0, iw - 1)
                    val rgb = img.getRGB(sx, sy)
                    val lum = (77 * ((rgb ushr 16) and 0xFF) + 150 * ((rgb ushr 8) and 0xFF) + 29 * (rgb and 0xFF)) / 65280f
                    patch[py * PATCH + px] = sqrt(lum.coerceIn(0f, 1f))
                }
            }
            return patch
        }

        /** Normalisation locale par tuile 16×16 (moyenne nulle, écart-type unitaire) : compense la lumière cinéma. */
        private fun normalizePatch(patch: FloatArray) {
            for (gy in 0 until GRID) {
                for (gx in 0 until GRID) {
                    normalizeCell(patch, gx, gy)
                }
            }
        }

        private fun normalizeCell(patch: FloatArray, gx: Int, gy: Int) {
            var sum = 0f
            var sq = 0f
            for (dy in 0 until CELL) {
                val row = (gy * CELL + dy) * PATCH + gx * CELL
                for (dx in 0 until CELL) {
                    val v = patch[row + dx]
                    sum += v
                    sq += v * v
                }
            }
            val n = (CELL * CELL).toFloat()
            val mean = sum / n
            val std = sqrt((sq / n - mean * mean).coerceAtLeast(1e-5f))
            for (dy in 0 until CELL) {
                val row = (gy * CELL + dy) * PATCH + gx * CELL
                for (dx in 0 until CELL) {
                    patch[row + dx] = ((patch[row + dx] - mean) / std).coerceIn(-3f, 3f)
                }
            }
        }

        private fun computeDescriptor(patch: FloatArray, mirror: Boolean): FloatArray {
            val desc = FloatArray(DIM)
            val lbpBase = 0
            val hogBase = GRID * GRID * LBP_BINS
            for (y in 1 until PATCH - 1) {
                val gy = y / CELL
                for (x in 1 until PATCH - 1) {
                    val gx = x / CELL
                    val cellIdx = gy * GRID + gx
                    val sx = if (mirror) PATCH - 1 - x else x
                    val c = patch[y * PATCH + sx]
                    val code = lbpCode(patch, sx, y, c)
                    desc[lbpBase + cellIdx * LBP_BINS + (code and 0x0F)] += 1f
                    val dx = patch[y * PATCH + (sx + 1).coerceAtMost(PATCH - 1)] - patch[y * PATCH + (sx - 1).coerceAtLeast(0)]
                    val dy = patch[(y + 1) * PATCH + sx] - patch[(y - 1) * PATCH + sx]
                    val mag = sqrt(dx * dx + dy * dy)
                    val angle = atan2(dy.toDouble(), (if (mirror) -dx else dx).toDouble())
                    val bin = (((angle + PI) / (2.0 * PI) * HOG_BINS).toInt() % HOG_BINS + HOG_BINS) % HOG_BINS
                    desc[hogBase + cellIdx * HOG_BINS + bin] += mag
                }
            }
            l2Normalize(desc)
            return desc
        }

        private fun lbpCode(p: FloatArray, x: Int, y: Int, c: Float): Int {
            var code = 0
            if (p[(y - 1) * PATCH + (x - 1)] >= c) code = code or 1
            if (p[(y - 1) * PATCH + x] >= c) code = code or 2
            if (p[(y - 1) * PATCH + (x + 1)] >= c) code = code or 4
            if (p[y * PATCH + (x + 1)] >= c) code = code or 8
            if (p[(y + 1) * PATCH + (x + 1)] >= c) code = code or 16
            if (p[(y + 1) * PATCH + x] >= c) code = code or 32
            if (p[(y + 1) * PATCH + (x - 1)] >= c) code = code or 64
            if (p[y * PATCH + (x - 1)] >= c) code = code or 128
            return (code xor (code ushr 4)) and 0x0F
        }

        private fun l2Normalize(v: FloatArray) {
            var norm = 0f
            for (x in v) norm += x * x
            if (norm <= 1e-12f) return
            val inv = 1f / sqrt(norm)
            for (i in v.indices) v[i] *= inv
        }

        private fun downloadPortrait(url: String): ByteArray? {
            val conn = (URI(url).toURL().openConnection() as? HttpURLConnection) ?: return null
            conn.connectTimeout = CONNECT_TIMEOUT_MS
            conn.readTimeout = READ_TIMEOUT_MS
            conn.setRequestProperty("User-Agent", "Laststream")
            return try {
                if (conn.responseCode in 200..299) conn.inputStream.use { it.readBytes() } else null
            } finally {
                conn.disconnect()
            }
        }
    }
}
