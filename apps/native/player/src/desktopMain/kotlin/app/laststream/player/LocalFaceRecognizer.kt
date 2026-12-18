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
import kotlin.math.roundToInt

/**
 * Reconnaissance faciale locale sur bureau (parité `apps/web/src/faces/sface.ts` + `match.ts`) :
 * compare les visages détectés par [PicoFaceDetector] aux portraits TMDB du casting via le modèle neuronal
 * SFace (128 dimensions, OpenCV Zoo). En cas de doute ou si le modèle n'est pas disponible, le visage reste
 * « Non identifié » plutôt que d'afficher un mauvais acteur.
 */
internal class LocalFaceRecognizer(
    private val fetchBytes: (String) -> ByteArray? = ::downloadPortrait,
    private val embedder: (BufferedImage, DetectedRegion) -> FloatArray? = SfaceOnnxEngine::embed,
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
            val queryVecs = faces.map { f -> embedder(img, f) }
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
        val vec = embedder(img, box) ?: return null
        portraitCache[url] = vec
        return vec
    }

    internal companion object {
        private const val MAX_CAST = 20
        private const val MAX_CACHE = 240
        private const val CONNECT_TIMEOUT_MS = 2_500
        private const val READ_TIMEOUT_MS = 3_000

        /** Seuil cosinus SFace (calibré sur recadrage Pico sans repères 5 points) : évite les faux positifs. */
        internal const val MIN_COSINE = 0.44f
        internal const val HIGH_COSINE = 0.60f
        internal const val MIN_MARGIN = 0.08f

        /** Associe au mieux chaque visage à un acteur distinct du casting (affectation gloutonne 1-à-1). */
        internal fun matchFaces(
            queries: List<FloatArray?>,
            refs: List<Pair<CastPortraitRef, FloatArray>>,
        ): List<FaceRecognitionMatch> {
            if (queries.isEmpty() || refs.isEmpty()) return emptyList()
            val proposals = queries.indices.mapNotNull { fi ->
                val q = queries[fi] ?: return@mapNotNull null
                bestMatchFor(fi, q, refs)
            }.sortedByDescending { it.third }
            val usedFaces = HashSet<Int>()
            val usedCast = HashSet<Int>()
            val out = mutableListOf<FaceRecognitionMatch>()
            for ((fi, ri, sim) in proposals) {
                if (!usedFaces.add(fi) || !usedCast.add(ri)) continue
                val member = refs[ri].first
                val likeness = ((sim / 0.72f) * 100f).roundToInt().coerceIn(50, 99)
                out += FaceRecognitionMatch(fi, member.id, member.name, member.role, member.photoUrl, likeness)
            }
            return out
        }

        private fun bestMatchFor(
            faceIndex: Int,
            query: FloatArray,
            refs: List<Pair<CastPortraitRef, FloatArray>>,
        ): Triple<Int, Int, Float>? {
            var bestIdx = -1
            var bestSim = -2f
            var secondSim = -2f
            for (ri in refs.indices) {
                val sim = dot(query, refs[ri].second)
                if (sim > bestSim) {
                    secondSim = bestSim
                    bestSim = sim
                    bestIdx = ri
                } else if (sim > secondSim) {
                    secondSim = sim
                }
            }
            val margin = if (secondSim > -2f) bestSim - secondSim else 1f
            val accepted = bestIdx >= 0 && bestSim >= MIN_COSINE && (margin >= MIN_MARGIN || bestSim >= HIGH_COSINE)
            return if (accepted) Triple(faceIndex, bestIdx, bestSim) else null
        }

        internal fun dot(a: FloatArray, b: FloatArray): Float {
            var s = 0f
            for (i in a.indices) s += a[i] * b[i]
            return s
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
