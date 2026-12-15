package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.SourcesFixtures
import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.SessionStore
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.settings.InMemorySettings
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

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
}
