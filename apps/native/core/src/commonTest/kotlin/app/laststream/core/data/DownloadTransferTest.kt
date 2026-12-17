package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.SourcesFixtures
import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.SessionStore
import app.laststream.core.api.headersForRedirect
import app.laststream.core.api.resolveRedirectUrl
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.StreamSource
import app.laststream.core.settings.InMemorySettings
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DownloadTransferTest {
    private fun transfer(server: FakeServer, store: DownloadStore): DownloadTransfer =
        DownloadTransfer(ApiClient(server.engine, Fixtures.BASE, SessionStore(InMemorySettings()) { 0 }) { 0 }, store)

    private fun storeWith(prefix: String) = MemoryDownloadStore().also { it.append("f.mkv", prefix.encodeToByteArray(), prefix.length) }

    @Test
    fun repriseParRange() = runTest {
        val s = FakeServer()
        s.on(HttpMethod.Get, "/film.mkv") { r -> Reply(206, "56789", mapOf("Content-Range" to "bytes 5-9/10")).also { assertEquals("bytes=5-", r.headers["range"]) } }
        val store = storeWith("01234")
        val progress = mutableListOf<Pair<Long, Long?>>()
        transfer(s, store).fetch(SourcesFixtures.film, "f.mkv") { d, t -> progress += d to t }
        assertEquals(10L, store.size("f.mkv"))
        assertEquals(10L to 10L, progress.last())
    }

    @Test
    fun fichierEntierRenvoyeRepartDeZero() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(200, "abcdef") } }
        val store = storeWith("xyz")
        transfer(s, store).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> }
        assertEquals(6L, store.size("f.mkv"))
    }

    @Test
    fun dejaComplet() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(416, "") } }
        val store = storeWith("0123")
        transfer(s, store).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> }
        assertEquals(4L, store.size("f.mkv"))
    }

    @Test
    fun plageQuiNeCorrespondPas() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(206, "zz", mapOf("Content-Range" to "bytes 0-1/2")) } }
        val e = assertFailsWith<DownloadFailure> { transfer(s, storeWith("01")).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(DownloadErrorCode.RangeMismatch, e.code)
    }

    @Test
    fun erreurServeurEstReseau() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(503, "") } }
        val e = assertFailsWith<ApiException> { transfer(s, MemoryDownloadStore()).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(ApiException.NETWORK, e.code)
    }

    @Test
    fun fichierTronqueEstReseau() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(206, "5", mapOf("Content-Range" to "bytes 5-9/10")) } }
        val e = assertFailsWith<ApiException> { transfer(s, storeWith("01234")).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(ApiException.NETWORK, e.code)
    }

    @Test
    fun stockagePleinRemonteTelQuel() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(200, "abc") } }
        val full = object : DownloadStore by MemoryDownloadStore() {
            override fun append(name: String, bytes: ByteArray, len: Int) = throw DownloadStoreException("store_full")
        }
        assertEquals("store_full", assertFailsWith<DownloadStoreException> { transfer(s, full).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }.code)
    }

    @Test
    fun pageHtmlEstLienPerime() = runTest {
        val s = FakeServer().also {
            it.on(HttpMethod.Get, "/film.mkv") { Reply(200, "<html>expired</html>", mapOf("Content-Type" to "text/html; charset=utf-8")) }
        }
        val e = assertFailsWith<DownloadFailure> { transfer(s, MemoryDownloadStore()).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(DownloadErrorCode.LinkExpired, e.code)
    }

    @Test
    fun tropDeRequetesEstReseau() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(429, "") } }
        val e = assertFailsWith<ApiException> { transfer(s, MemoryDownloadStore()).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(ApiException.NETWORK, e.code)
    }

    @Test
    fun plage416IncoherenteEstRangeMismatch() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(416, "", mapOf("Content-Range" to "bytes */2")) } }
        val e = assertFailsWith<DownloadFailure> { transfer(s, storeWith("0123")).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(DownloadErrorCode.RangeMismatch, e.code)
    }

    @Test
    fun corpsVideSansLongueurEstReseau() = runTest {
        val s = FakeServer().also { it.on(HttpMethod.Get, "/film.mkv") { Reply(200, "") } }
        val e = assertFailsWith<ApiException> { transfer(s, MemoryDownloadStore()).fetch(SourcesFixtures.film, "f.mkv") { _, _ -> } }
        assertEquals(ApiException.NETWORK, e.code)
    }

    @Test
    fun redirectionEtUserAgentParDefaut() = runTest {
        var seenUa: String? = null
        var seenAuth: String? = null
        val s = FakeServer().also { srv ->
            srv.on(HttpMethod.Get, "/redirect") { Reply(302, "", mapOf("Location" to "http://other.test/final.mkv")) }
            srv.on(HttpMethod.Get, "/final.mkv") { r ->
                seenUa = r.headers["user-agent"]
                seenAuth = r.headers["authorization"]
                Reply(200, "VIDEO123")
            }
        }
        val store = MemoryDownloadStore()
        val src = StreamSource("r", "r", "https://cdn.test/redirect", "Debrid", headers = mapOf("Authorization" to "Bearer secret"))
        transfer(s, store).fetch(src, "f.mkv") { _, _ -> }
        assertEquals(8L, store.size("f.mkv"))
        assertEquals("Laststream", seenUa)
        assertEquals(null, seenAuth)
    }

    @Test
    fun normalisationNomsEtRedirections() {
        assertEquals("movie_603.mkv", sanitizeDownloadName("movie_603.mkv"))
        assertEquals("a_b_c_d_e.mkv", sanitizeDownloadName("a:b?c*d/e.mkv"))
        assertEquals("dl_CON.mkv", sanitizeDownloadName("CON.mkv"))
        assertEquals("dl_nul", sanitizeDownloadName("nul"))
        assertEquals("download.mkv", sanitizeDownloadName("..."))
        assertEquals("https://cdn.test/b/c.mkv", resolveRedirectUrl("https://cdn.test/a/x", "/b/c.mkv"))
        assertEquals("https://other.test/f.mkv", resolveRedirectUrl("https://cdn.test/a", "//other.test/f.mkv"))
        assertEquals("http://plain.test/f.mkv", resolveRedirectUrl("https://cdn.test/a", "http://plain.test/f.mkv"))
        val same = headersForRedirect("https://cdn.test/a", "https://cdn.test/b", mapOf("Authorization" to "x", "X-Test" to "1"))
        assertEquals("x", same["Authorization"])
        val cross = headersForRedirect("https://cdn.test/a", "https://other.test/b", mapOf("Authorization" to "x", "Cookie" to "c", "X-Test" to "1"))
        assertFalse("Authorization" in cross)
        assertFalse("Cookie" in cross)
        assertEquals("1", cross["X-Test"])
        assertTrue(RealDownloadsRepository.isDownloadableUrl("https://cdn.test/movie.mkv"))
        assertTrue(RealDownloadsRepository.isDownloadableUrl("http://nas.local/movie.mp4"))
        assertFalse(RealDownloadsRepository.isDownloadableUrl("https://cdn.test/live/index.m3u8?token=1"))
        assertFalse(RealDownloadsRepository.isDownloadableUrl("file:///tmp/movie.mkv"))
    }
}
