package app.laststream.core.contract

import app.laststream.core.data.YouTubeTrailerResolver
import app.laststream.core.repo.NoTrailerStreamResolver
import app.laststream.core.repo.TrailerStreamResolver
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Concept 3 — Contrat du port TrailerStreamResolver, exécuté sur l'implémentation vide et sur YouTubeTrailerResolver.

abstract class TrailerStreamResolverContract {
    abstract fun resolver(): TrailerStreamResolver
    abstract val expectsDirectStream: Boolean

    @Test
    fun rejetteCleInvalideSansException() = runTest {
        assertNull(resolver().resolve(""))
        assertNull(resolver().resolve("bad!key"))
    }

    @Test
    fun resoutUneCleValideSelonLeContrat() = runTest {
        val stream = resolver().resolve("Way9Dexny3w", lowEnd = false)
        if (expectsDirectStream) {
            assertTrue(stream != null && stream.videoUrl.startsWith("https://"))
        } else {
            assertNull(stream)
        }
    }
}

class NoTrailerStreamResolverContractTest : TrailerStreamResolverContract() {
    override fun resolver(): TrailerStreamResolver = NoTrailerStreamResolver
    override val expectsDirectStream: Boolean = false
}

class YouTubeTrailerResolverContractTest : TrailerStreamResolverContract() {
    override fun resolver(): TrailerStreamResolver = YouTubeTrailerResolver(
        MockEngine {
            respond(
                """
                {
                  "playabilityStatus": { "status": "OK" },
                  "streamingData": {
                    "hlsManifestUrl": "https://manifest.example/trailer.m3u8"
                  }
                }
                """.trimIndent(),
                HttpStatusCode.OK,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        },
    )

    override val expectsDirectStream: Boolean = true
}
