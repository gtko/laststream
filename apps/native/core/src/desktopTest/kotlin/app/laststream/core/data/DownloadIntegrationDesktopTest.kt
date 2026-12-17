package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.DownloadState
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.settings.InMemorySettings
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.io.File
import java.net.InetSocketAddress
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Tests d'intégration réels sur bureau Windows : vrai serveur HTTP local (`HttpServer`), vrai moteur `OkHttp`,
 * vrai `FileDownloadStore` dans un dossier temporaire (redirections 302/307, reprise `Range` 206, gros flux sans
 * expiration, transfert chunked sans `Content-Length`, page HTML rejetée, caractères interdits Windows, annulation
 * avec suppression propre du fichier verrouillé).
 */
class DownloadIntegrationDesktopTest {
    private lateinit var tempDir: File
    private lateinit var server: HttpServer
    private lateinit var baseUrl: String

    @BeforeTest
    fun setUp() {
        tempDir = Files.createTempDirectory("laststream-dl-int-").toFile()
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = Executors.newCachedThreadPool()
        server.start()
        baseUrl = "http://127.0.0.1:${server.address.port}"
    }

    @AfterTest
    fun tearDown() {
        server.stop(0)
        tempDir.deleteRecursively()
    }

    private fun newApi(): ApiClient =
        ApiClient(defaultHttpEngine(), baseUrl, SessionStore(InMemorySettings()) { 0 }) { 0 }

    @Test
    fun fileDownloadStoreWindowsSanitisationEtDossierInexistant() {
        val nested = File(File(tempDir, "Laststream"), "Downloads")
        val store = FileDownloadStore(nested)
        // Avant création du dossier : espace libre remonté depuis l'ancêtre existant.
        val (usedBefore, freeBefore) = store.usage()
        assertEquals(0L, usedBefore)
        assertTrue((freeBefore ?: 0L) > 0L)

        // Caractères interdits sous Windows (`:`, `?`, `*`, `/`, `<`, `>`, `|`, `"`) et noms réservés.
        val nasty = "Spider-Man: No Way? *Final/Cut* <4K>|\"Deluxe\".mkv"
        store.open(nasty).useSink { sink ->
            sink.append("HELLO".encodeToByteArray(), 5)
            sink.append("WORLD".encodeToByteArray(), 5)
        }
        assertTrue(nested.isDirectory)
        assertEquals(10L, store.size(nasty))
        val target = File(store.pathOf(nasty))
        assertTrue(target.isFile)
        assertEquals("HELLOWORLD", target.readText())

        store.append("CON.mkv", "ok".encodeToByteArray(), 2)
        assertEquals(2L, store.size("CON.mkv"))
        assertTrue(File(store.pathOf("CON.mkv")).name.startsWith("dl_CON"))

        val (usedAfter, _) = store.usage()
        assertEquals(12L, usedAfter)

        store.truncate(nasty)
        assertEquals(0L, store.size(nasty))
        store.remove(nasty)
        assertFalse(target.exists())

        // Chemin par défaut Windows vs Linux.
        val winDir = FileDownloadStore.defaultDir(osName = "Windows 11", localAppData = tempDir.absolutePath, home = tempDir.absolutePath)
        assertEquals(File(File(tempDir, "Laststream"), "Downloads"), winDir)
        val linDir = FileDownloadStore.defaultDir(osName = "Linux", localAppData = null, home = tempDir.absolutePath)
        assertEquals(File(File(tempDir, ".laststream"), "downloads"), linDir)
    }

    @Test
    fun redirection302EtRepriseRange206SurVraiServeur() = runBlocking(Dispatchers.IO) {
        val payload = ByteArray(256 * 1024) { (it % 251).toByte() }
        var seenRange: String? = null
        var seenUa: String? = null

        server.createContext("/debrid/start") { ex ->
            ex.responseHeaders.add("Location", "/cdn/hop")
            ex.sendResponseHeaders(302, -1)
            ex.close()
        }
        server.createContext("/cdn/hop") { ex ->
            ex.responseHeaders.add("Location", "$baseUrl/cdn/movie.mkv")
            ex.sendResponseHeaders(307, -1)
            ex.close()
        }
        server.createContext("/cdn/movie.mkv") { ex ->
            seenRange = ex.requestHeaders.getFirst("Range")
            seenUa = ex.requestHeaders.getFirst("User-Agent")
            val start = seenRange?.removePrefix("bytes=")?.removeSuffix("-")?.toIntOrNull() ?: 0
            val slice = payload.copyOfRange(start, payload.size)
            if (start > 0) {
                ex.responseHeaders.add("Content-Range", "bytes $start-${payload.size - 1}/${payload.size}")
                ex.sendResponseHeaders(206, slice.size.toLong())
            } else {
                ex.sendResponseHeaders(200, slice.size.toLong())
            }
            ex.responseBody.use { it.write(slice) }
        }

        val store = FileDownloadStore(File(tempDir, "dl"))
        val prefixLen = 100_000
        store.append("movie_1.mkv", payload, prefixLen)

        val progress = mutableListOf<Pair<Long, Long?>>()
        val transfer = DownloadTransfer(newApi(), store)
        val source = StreamSource("s1", "Film", "$baseUrl/debrid/start", "Real-Debrid", "1080p", payload.size.toLong(), filename = "Film.1080p.mkv")
        transfer.fetch(source, "movie_1.mkv") { done, total -> progress += done to total }

        assertEquals("bytes=$prefixLen-", seenRange)
        assertEquals("Laststream", seenUa)
        assertEquals(payload.size.toLong(), store.size("movie_1.mkv"))
        assertEquals(payload.size.toLong() to payload.size.toLong(), progress.last())
        assertContentEquals(payload, File(store.pathOf("movie_1.mkv")).readBytes())
    }

    @Test
    fun grosFluxChunkedSansContentLengthEtLectureHorsLigne() = runBlocking(Dispatchers.IO) {
        val totalBytes = 3 * 1024 * 1024 // 3 Mio envoyés en chunked sans Content-Length
        val chunk = ByteArray(64 * 1024) { 0x5A }
        server.createContext("/chunked.mkv") { ex ->
            ex.responseHeaders.add("Content-Type", "video/x-matroska")
            ex.sendResponseHeaders(200, 0) // 0 = chunked (pas de Content-Length)
            ex.responseBody.use { out ->
                repeat(totalBytes / chunk.size) { out.write(chunk) }
            }
        }

        val store = FileDownloadStore(File(tempDir, "dl-chunked"))
        val settings = InMemorySettings()
        val source = StreamSource("c1", "Chunked", "$baseUrl/chunked.mkv", "Addon", "4K", filename = "Spider-Man: No Way Home?.mkv")
        val title = TitleSummary("634649", MediaType.Movie, "Spider-Man: No Way Home? *Cut*")
        val req = PlayRequest(title)
        val repo = RealDownloadsRepository(settings, store, DownloadTransfer(newApi(), store), { listOf(source) }, this, { 1000L }, pause = {})

        repo.enqueue(req, source)
        val done = withTimeout(15_000) {
            repo.items.first { it.singleOrNull()?.state == DownloadState.Done }.single()
        }
        assertEquals(totalBytes.toLong(), done.bytesDone)
        assertEquals(totalBytes.toLong(), done.bytesTotal)

        val offline = assertNotNull(repo.offlineSource(req))
        assertEquals(RealDownloadsRepository.OFFLINE, offline.origin)
        assertEquals(RealDownloadsRepository.OFFLINE_SCORE, offline.score)
        assertTrue(File(offline.url).isFile)
        assertEquals(totalBytes.toLong(), File(offline.url).length())
    }

    @Test
    fun annulationSupprimeProprementLeFichierSousWindows() = runBlocking(Dispatchers.IO) {
        val started = CountDownLatch(1)
        server.createContext("/slow.mkv") { ex ->
            ex.sendResponseHeaders(200, 10_000_000L)
            try {
                ex.responseBody.use { out ->
                    out.write(ByteArray(32 * 1024) { 1 })
                    out.flush()
                    started.countDown()
                    repeat(200) {
                        Thread.sleep(50)
                        out.write(ByteArray(1024) { 2 })
                        out.flush()
                    }
                }
            } catch (_: Exception) {
                // Fermeture côté client attendue lors de l'annulation.
            }
        }

        val store = FileDownloadStore(File(tempDir, "dl-cancel"))
        val settings = InMemorySettings()
        val source = StreamSource("slow", "Slow", "$baseUrl/slow.mkv", "Debrid", "1080p", 10_000_000L, filename = "slow.mkv")
        val req = PlayRequest(TitleSummary("999", MediaType.Movie, "Slow Film"))
        val repo = RealDownloadsRepository(settings, store, DownloadTransfer(newApi(), store), { listOf(source) }, this, { 1000L }, pause = {})

        repo.enqueue(req, source)
        assertTrue(started.await(10, TimeUnit.SECONDS))
        val path = store.pathOf("movie_999.mkv")
        repo.apply("movie:999", DownloadAction.Remove)

        assertTrue(repo.items.value.isEmpty())
        assertFalse(File(path).exists(), "le fichier partiel doit être fermé puis supprimé sur Windows")
        assertNull(repo.offlineSource(req))
    }

    @Test
    fun pageHtmlDuDebrideurRejeteeCommeLienPerime() = runBlocking(Dispatchers.IO) {
        server.createContext("/expired.mkv") { ex ->
            val html = "<!doctype html><html><body>Expired</body></html>".encodeToByteArray()
            ex.responseHeaders.add("Content-Type", "text/html; charset=utf-8")
            ex.sendResponseHeaders(200, html.size.toLong())
            ex.responseBody.use { it.write(html) }
        }
        val store = FileDownloadStore(File(tempDir, "dl-html"))
        val source = StreamSource("h", "H", "$baseUrl/expired.mkv", "Debrid", "1080p", filename = "expired.mkv")
        val req = PlayRequest(TitleSummary("404", MediaType.Movie, "Expired"))
        val repo = RealDownloadsRepository(InMemorySettings(), store, DownloadTransfer(newApi(), store), { listOf(source) }, this, { 1000L }, pause = {})

        repo.enqueue(req, source)
        val failed = withTimeout(10_000) {
            repo.items.first { it.singleOrNull()?.state == DownloadState.Error }.single()
        }
        assertEquals(DownloadErrorCode.LinkExpired, failed.error)
        assertNull(repo.offlineSource(req))
    }

    private inline fun DownloadSink.useSink(block: (DownloadSink) -> Unit) {
        try {
            block(this)
        } finally {
            close()
        }
    }
}
