package app.laststream.core.data

import app.laststream.core.model.TrailerStream
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Analyseur pur d'une réponse YouTube InnerTube `/youtubei/v1/player` : choisit le meilleur flux direct
 * (HLS, ou couple vidéo H.264/VP9 + audio AAC/Opus, ou MP4 multiplexé) jouable par `libmpv`.
 */
object InnerTubeParser {
    private val json = Json { ignoreUnknownKeys = true }

    private data class FormatCandidate(
        val url: String,
        val mimeType: String,
        val height: Int,
        val bitrate: Int,
    )

    fun parse(body: String, userAgent: String, lowEnd: Boolean = false): TrailerStream? {
        val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: return null
        val status = root["playabilityStatus"]?.jsonObject?.get("status")?.jsonPrimitive?.contentOrNull
        if (status != "OK") return null

        val duration = root["videoDetails"]?.jsonObject?.get("lengthSeconds")?.jsonPrimitive?.doubleOrNull
        val streaming = root["streamingData"]?.jsonObject ?: return null
        val headers = if (userAgent.isNotBlank()) mapOf("User-Agent" to userAgent) else emptyMap()

        val hls = streaming["hlsManifestUrl"]?.jsonPrimitive?.contentOrNull?.takeIf(::isHttpUrl)
        if (hls != null) {
            return TrailerStream(videoUrl = hls, headers = headers, durationSec = duration)
        }

        val adaptive = parseFormats(streaming["adaptiveFormats"] as? JsonArray)
        val maxHeight = if (lowEnd) 720 else 1080
        val bestVideo = pickBestVideo(adaptive, maxHeight)
        if (bestVideo != null) {
            val bestAudio = pickBestAudio(adaptive)
            return TrailerStream(
                videoUrl = bestVideo.url,
                audioUrl = bestAudio?.url,
                headers = headers,
                durationSec = duration,
            )
        }

        val muxed = parseFormats(streaming["formats"] as? JsonArray)
        val bestMuxed = pickBestVideo(muxed, maxHeight) ?: return null
        return TrailerStream(videoUrl = bestMuxed.url, headers = headers, durationSec = duration)
    }

    private fun parseFormats(array: JsonArray?): List<FormatCandidate> {
        if (array == null) return emptyList()
        return array.mapNotNull { el ->
            val obj = el as? JsonObject ?: return@mapNotNull null
            val url = obj["url"]?.jsonPrimitive?.contentOrNull?.takeIf(::isHttpUrl) ?: return@mapNotNull null
            val mime = obj["mimeType"]?.jsonPrimitive?.contentOrNull.orEmpty()
            if (mime.isBlank()) return@mapNotNull null
            FormatCandidate(
                url = url,
                mimeType = mime,
                height = obj["height"]?.jsonPrimitive?.intOrNull ?: 0,
                bitrate = obj["bitrate"]?.jsonPrimitive?.intOrNull ?: 0,
            )
        }
    }

    private fun pickBestVideo(candidates: List<FormatCandidate>, maxHeight: Int): FormatCandidate? {
        val videos = candidates.filter { it.mimeType.startsWith("video/", ignoreCase = true) }
        if (videos.isEmpty()) return null
        val capped = videos.filter { it.height in 1..maxHeight }.ifEmpty { videos }
        return capped.sortedWith(
            compareByDescending<FormatCandidate> { it.height }
                .thenBy { videoCodecRank(it.mimeType) }
                .thenBy { if (it.mimeType.startsWith("video/mp4", ignoreCase = true)) 0 else 1 }
                .thenByDescending { it.bitrate },
        ).firstOrNull()
    }

    private fun pickBestAudio(candidates: List<FormatCandidate>): FormatCandidate? {
        val audios = candidates.filter { it.mimeType.startsWith("audio/", ignoreCase = true) }
        if (audios.isEmpty()) return null
        return audios.sortedWith(
            compareBy<FormatCandidate> { if (it.mimeType.startsWith("audio/mp4", ignoreCase = true)) 0 else 1 }
                .thenByDescending { it.bitrate },
        ).firstOrNull()
    }

    private fun videoCodecRank(mimeType: String): Int {
        val lower = mimeType.lowercase()
        return when {
            "avc1" in lower -> 0
            "vp09" in lower || "vp9" in lower -> 1
            "av01" in lower -> 2
            else -> 3
        }
    }

    private fun isHttpUrl(url: String): Boolean =
        url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)
}
