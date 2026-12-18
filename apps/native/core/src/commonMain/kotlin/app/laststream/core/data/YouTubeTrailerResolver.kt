package app.laststream.core.data

import app.laststream.core.api.systemNowMillis
import app.laststream.core.model.TrailerStream
import app.laststream.core.repo.TrailerStreamResolver
import io.ktor.client.HttpClient
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * Résolveur de bandes-annonces YouTube via l'API InnerTube (`/youtubei/v1/player`) :
 * essaie d'abord le client Android puis iOS, et vérifie qu'un premier octet (`Range: bytes=0-0`) répond bien
 * (évite les URL 403 sans jeton PO) afin d'obtenir un flux MP4/AAC direct lisible par `libmpv` sans `yt-dlp`.
 */
class YouTubeTrailerResolver(
    engine: HttpClientEngine,
    private val clock: () -> Long = ::systemNowMillis,
    private val endpoint: String = PLAYER_ENDPOINT,
) : TrailerStreamResolver {
    private val http = HttpClient(engine) { expectSuccess = false }
    private val cache = LinkedHashMap<String, CacheEntry>()

    private data class CacheEntry(val stream: TrailerStream, val expiresAtMs: Long)

    private data class ClientProfile(
        val name: String,
        val version: String,
        val userAgent: String,
        val osName: String,
        val osVersion: String,
        val deviceMake: String? = null,
        val deviceModel: String? = null,
        val androidSdkVersion: Int? = null,
    )

    override suspend fun resolve(youtubeKey: String, lowEnd: Boolean): TrailerStream? {
        if (!YOUTUBE_KEY.matches(youtubeKey)) return null
        val cacheKey = "$youtubeKey:$lowEnd"
        val now = clock()
        cache[cacheKey]?.takeIf { it.expiresAtMs > now }?.let { return it.stream }

        for (profile in PROFILES) {
            val stream = fetchWithProfile(youtubeKey, profile, lowEnd)
            if (stream != null && probePlayable(stream)) {
                putCache(cacheKey, stream, now + CACHE_TTL_MS)
                return stream
            }
        }
        return null
    }

    private suspend fun probePlayable(stream: TrailerStream): Boolean = try {
        val response = http.get(stream.videoUrl) {
            header(HttpHeaders.Range, "bytes=0-0")
            stream.headers.forEach { (k, v) -> header(k, v) }
        }
        response.status.isSuccess()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        false
    }

    private suspend fun fetchWithProfile(
        youtubeKey: String,
        profile: ClientProfile,
        lowEnd: Boolean,
    ): TrailerStream? = try {
        val response = http.post(endpoint) {
            contentType(ContentType.Application.Json)
            header(HttpHeaders.UserAgent, profile.userAgent)
            setBody(buildPayload(youtubeKey, profile))
        }
        if (!response.status.isSuccess()) null
        else InnerTubeParser.parse(response.bodyAsText(), profile.userAgent, lowEnd)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private fun buildPayload(youtubeKey: String, profile: ClientProfile): String = buildJsonObject {
        put("videoId", youtubeKey)
        put("contentCheckOk", true)
        put("racyCheckOk", true)
        putJsonObject("context") {
            putJsonObject("client") {
                put("clientName", profile.name)
                put("clientVersion", profile.version)
                put("osName", profile.osName)
                put("osVersion", profile.osVersion)
                put("hl", "fr")
                put("gl", "FR")
                profile.deviceMake?.let { put("deviceMake", it) }
                profile.deviceModel?.let { put("deviceModel", it) }
                profile.androidSdkVersion?.let { put("androidSdkVersion", it) }
            }
        }
    }.toString()

    private fun putCache(key: String, stream: TrailerStream, expiresAtMs: Long) {
        cache[key] = CacheEntry(stream, expiresAtMs)
        while (cache.size > MAX_CACHE_ENTRIES) {
            val oldest = cache.entries.firstOrNull()?.key ?: break
            cache.remove(oldest)
        }
    }

    companion object {
        private const val PLAYER_ENDPOINT = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
        private const val CACHE_TTL_MS = 20 * 60 * 1000L
        private const val MAX_CACHE_ENTRIES = 32
        private val YOUTUBE_KEY = Regex("^[A-Za-z0-9_-]{6,20}$")

        private val PROFILES = listOf(
            ClientProfile(
                name = "ANDROID",
                version = "20.10.38",
                userAgent = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip",
                osName = "Android",
                osVersion = "14",
                androidSdkVersion = 34,
            ),
            ClientProfile(
                name = "IOS",
                version = "20.10.4",
                userAgent = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
                osName = "iPhone",
                osVersion = "18.3.2.22D82",
                deviceMake = "Apple",
                deviceModel = "iPhone16,2",
            ),
        )
    }
}
