package app.laststream.core.data

import app.laststream.core.repo.NoTrailerStreamResolver
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class YouTubeTrailerResolverTest {
    private val adaptiveJson = """
        {
          "playabilityStatus": { "status": "OK" },
          "videoDetails": { "lengthSeconds": "154" },
          "streamingData": {
            "adaptiveFormats": [
              { "itag": 399, "url": "https://cdn.example/1080-av1.mp4", "mimeType": "video/mp4; codecs=\"av01.0.08M.08\"", "height": 1080, "bitrate": 1400000 },
              { "itag": 137, "url": "https://cdn.example/1080-h264.mp4", "mimeType": "video/mp4; codecs=\"avc1.640028\"", "height": 1080, "bitrate": 3000000 },
              { "itag": 247, "url": "https://cdn.example/720-vp9.webm", "mimeType": "video/webm; codecs=\"vp09.00.31.08\"", "height": 720, "bitrate": 820000 },
              { "itag": 136, "url": "https://cdn.example/720-h264.mp4", "mimeType": "video/mp4; codecs=\"avc1.4D401F\"", "height": 720, "bitrate": 810000 },
              { "itag": 251, "url": "https://cdn.example/audio-opus.webm", "mimeType": "audio/webm; codecs=\"opus\"", "bitrate": 138000 },
              { "itag": 140, "url": "https://cdn.example/audio-aac.m4a", "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 130000 }
            ]
          }
        }
    """.trimIndent()

    @Test
    fun parserPrefersH2641080pAndAacAudio() {
        val stream = assertNotNull(InnerTubeParser.parse(adaptiveJson, "TestUA/1.0", lowEnd = false))
        assertEquals("https://cdn.example/1080-h264.mp4", stream.videoUrl)
        assertEquals("https://cdn.example/audio-aac.m4a", stream.audioUrl)
        assertEquals(mapOf("User-Agent" to "TestUA/1.0"), stream.headers)
        assertEquals(154.0, stream.durationSec)
    }

    @Test
    fun parserCapsAt720pInLowEndMode() {
        val stream = assertNotNull(InnerTubeParser.parse(adaptiveJson, "", lowEnd = true))
        assertEquals("https://cdn.example/720-h264.mp4", stream.videoUrl)
        assertEquals("https://cdn.example/audio-aac.m4a", stream.audioUrl)
        assertEquals(emptyMap(), stream.headers)
    }

    @Test
    fun parserPrefersHlsManifestWhenAvailable() {
        val body = """
            {
              "playabilityStatus": { "status": "OK" },
              "videoDetails": { "lengthSeconds": "90" },
              "streamingData": {
                "hlsManifestUrl": "https://manifest.example/trailer.m3u8"
              }
            }
        """.trimIndent()
        val stream = assertNotNull(InnerTubeParser.parse(body, "IosUA"))
        assertEquals("https://manifest.example/trailer.m3u8", stream.videoUrl)
        assertNull(stream.audioUrl)
        assertEquals(90.0, stream.durationSec)
    }

    @Test
    fun parserFallsBackToMuxedFormats() {
        val body = """
            {
              "playabilityStatus": { "status": "OK" },
              "streamingData": {
                "formats": [
                  { "itag": 18, "url": "https://cdn.example/muxed-360.mp4", "mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"", "height": 360, "bitrate": 500000 }
                ]
              }
            }
        """.trimIndent()
        val stream = assertNotNull(InnerTubeParser.parse(body, "UA"))
        assertEquals("https://cdn.example/muxed-360.mp4", stream.videoUrl)
        assertNull(stream.audioUrl)
    }

    @Test
    fun parserRejectsUnplayableOrMalformedPayloads() {
        assertNull(InnerTubeParser.parse("not json", "UA"))
        assertNull(InnerTubeParser.parse("""{"playabilityStatus":{"status":"LOGIN_REQUIRED"}}""", "UA"))
        assertNull(InnerTubeParser.parse("""{"playabilityStatus":{"status":"OK"}}""", "UA"))
        assertNull(InnerTubeParser.parse("""{"playabilityStatus":{"status":"OK"},"streamingData":{"formats":[{"url":"ftp://bad","mimeType":"video/mp4"}]}}""", "UA"))
    }

    @Test
    fun resolverCachesAndFallsBackWhenProfileUnplayableOrForbidden() = runTest {
        var now = 10_000L
        var playerCalls = 0
        val engine = MockEngine { request ->
            val url = request.url.toString()
            if ("youtubei/v1/player" in url) {
                playerCalls++
                val ua = request.headers[HttpHeaders.UserAgent].orEmpty()
                if ("android" in ua.lowercase()) {
                    // Android renvoie une URL qui répondra 403 : le résolveur doit basculer sur iOS.
                    respond(adaptiveJson.replace("https://cdn.example/", "https://forbidden.example/"), HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, "application/json"))
                } else {
                    respond(adaptiveJson, HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, "application/json"))
                }
            } else if ("forbidden.example" in url) {
                respond("", HttpStatusCode.Forbidden)
            } else {
                respond("x", HttpStatusCode.PartialContent)
            }
        }
        val resolver = YouTubeTrailerResolver(engine, clock = { now })

        // Clé invalide : aucun appel réseau.
        assertNull(resolver.resolve("bad!"))
        assertEquals(0, playerCalls)

        // Android 403 -> repli iOS 206 réussit (2 appels player).
        val first = assertNotNull(resolver.resolve("Way9Dexny3w"))
        assertEquals("https://cdn.example/1080-h264.mp4", first.videoUrl)
        assertEquals(2, playerCalls)

        // Cache hit : aucun nouvel appel.
        val cached = assertNotNull(resolver.resolve("Way9Dexny3w"))
        assertEquals(first, cached)
        assertEquals(2, playerCalls)

        // Expiration du cache (> 20 min) : nouvel appel.
        now += 21 * 60 * 1000L
        assertNotNull(resolver.resolve("Way9Dexny3w"))
        assertEquals(4, playerCalls)
    }

    @Test
    fun resolverReturnsNullWhenAllProfilesFailAndNoOpReturnsNull() = runTest {
        val engine = MockEngine {
            respond("server error", HttpStatusCode.InternalServerError)
        }
        val resolver = YouTubeTrailerResolver(engine)
        assertNull(resolver.resolve("Way9Dexny3w"))
        assertNull(NoTrailerStreamResolver.resolve("Way9Dexny3w"))
    }
}
