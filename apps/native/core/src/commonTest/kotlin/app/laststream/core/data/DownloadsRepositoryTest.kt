package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.SourcesFixtures
import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.DownloadState
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.settings.InMemorySettings
import io.ktor.http.HttpMethod
import kotlinx.coroutines.flow.first
import app.laststream.core.model.DownloadItem
import app.laststream.core.repo.DownloadsRepository
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DownloadsRepositoryTest {
    /** Le faux serveur répond sur un autre fil : on attend l'état voulu de la file. */
    private suspend fun DownloadsRepository.settle(cond: (DownloadItem) -> Boolean = { it.state == DownloadState.Done || it.state == DownloadState.Error }) {
        items.first { list -> list.isNotEmpty() && list.all(cond) }
    }

    private val matrix = PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix"))
    private val dune = PlayRequest(TitleSummary("438631", MediaType.Movie, "Dune"))

    private fun server(body: String = "0123456789", status: Int = 200) = FakeServer().also { s -> s.on(HttpMethod.Get, "/film.mkv") { Reply(status, body) } }

    @Test
    fun telechargementJusquAuBoutPuisLectureHorsLigne() = runTest {
        val store = MemoryDownloadStore()
        val settings = InMemorySettings()
        val repo = SourcesFixtures.downloads(server(), backgroundScope, settings, store)
        repo.enqueue(matrix, SourcesFixtures.film)
        assertEquals(DownloadState.Running, repo.items.value.single().state)
        repo.settle()
        val done = repo.items.value.single()
        assertEquals(DownloadState.Done, done.state)
        assertEquals(10, done.bytesDone)
        assertEquals(10L, store.size("movie_603.mkv"))
        val offline = assertNotNull(repo.offlineSource(matrix))
        assertEquals("memory://movie_603.mkv", offline.url)
        assertEquals(RealDownloadsRepository.OFFLINE, offline.origin)
        // L'index enregistré ne garde jamais le lien du flux.
        assertFalse(settings.get(RealDownloadsRepository.KEY).orEmpty().contains("cdn.test"))
        assertEquals(10L, repo.space().used)
        repo.apply(done.id, DownloadAction.Remove)
        assertEquals(0L, store.size("movie_603.mkv"))
        assertNull(repo.offlineSource(matrix))
    }

    @Test
    fun unSeulTransfertALaFoisDansLOrdreDeLaFile() = runTest {
        val repo = SourcesFixtures.downloads(server(), backgroundScope)
        repo.enqueue(matrix, SourcesFixtures.film)
        repo.enqueue(dune, SourcesFixtures.film)
        assertEquals(listOf(DownloadState.Running, DownloadState.Pending), repo.items.value.map { it.state })
        repo.apply("movie:438631", DownloadAction.Top)
        assertEquals(0, repo.items.value.first { it.id == "movie:438631" }.order)
        repo.apply("movie:438631", DownloadAction.Move(1))
        assertEquals(1, repo.items.value.first { it.id == "movie:438631" }.order)
        repo.settle()
        assertTrue(repo.items.value.all { it.state == DownloadState.Done })
    }

    @Test
    fun lienPerimeReessayeAvecUnLienNeufPuisAbandonne() = runTest {
        val repo = SourcesFixtures.downloads(server(status = 410), backgroundScope)
        repo.enqueue(matrix, SourcesFixtures.film)
        repo.settle()
        val failed = repo.items.value.single()
        assertEquals(DownloadState.Error, failed.state)
        assertEquals(DownloadErrorCode.LinkExpired, failed.error)
        repo.apply(failed.id, DownloadAction.Resume)
        assertEquals(0, repo.items.value.single().attempts)
    }

    @Test
    fun fluxQuiNeSeTelechargePas() = runTest {
        val repo = SourcesFixtures.downloads(server(status = 404), backgroundScope)
        repo.enqueue(matrix, SourcesFixtures.film)
        repo.settle()
        assertEquals(DownloadErrorCode.Content, repo.items.value.single().error)
    }

    @Test
    fun aucunFluxPourLeTitre() = runTest {
        val settings = InMemorySettings()
        val api = ApiClient(server().engine, Fixtures.BASE, SessionStore(settings) { 0 }) { 0 }
        val store = MemoryDownloadStore()
        val repo = RealDownloadsRepository(settings, store, DownloadTransfer(api, store), { emptyList<StreamSource>() }, backgroundScope, { 0 }, pause = {})
        repo.enqueue(matrix, SourcesFixtures.film)
        repo.settle()
        assertEquals(DownloadErrorCode.ResolveFailed, repo.items.value.single().error)
    }

    @Test
    fun unTransfertInterrompuRepartEnFileAuRedemarrage() = runTest {
        val settings = InMemorySettings()
        val first = SourcesFixtures.downloads(server(), backgroundScope, settings)
        first.enqueue(matrix, SourcesFixtures.film)
        // Relu par une nouvelle instance (app relancée) avant la fin : de nouveau lancé.
        val again = SourcesFixtures.downloads(server(), backgroundScope, settings)
        assertEquals(DownloadState.Running, again.items.value.single().state)
        again.apply("movie:603", DownloadAction.Pause)
        assertEquals(DownloadState.Paused, again.items.value.single().state)
        assertTrue(again.apply("absent", DownloadAction.Pause).isFailure)
    }

    @Test
    fun fluxResolusComposesDeLaMediathequeEtDesExtensions() = runTest {
        val owned = StreamSource("m", "m", "http://nas/f.mkv", "Plex", score = 1_000_000.0)
        val addon = StreamSource("a", "a", "https://cdn/a.mkv", "One", score = 3.0)
        val sources = object : app.laststream.core.repo.SourceRepository { override suspend fun streams(request: PlayRequest) = listOf(addon) }
        val list = app.laststream.core.demo.DemoSourceList(emptyList())
        val resolve = RealDownloadsRepository.resolverOf(sources, list)
        assertEquals(listOf(addon), resolve(matrix))
        val big = PlayRequest(TitleSummary("10378", MediaType.Movie, "Big Buck Bunny"))
        assertEquals(2, resolve(big).size)
        assertEquals(owned.score, resolve(big).first().score)
    }
}
