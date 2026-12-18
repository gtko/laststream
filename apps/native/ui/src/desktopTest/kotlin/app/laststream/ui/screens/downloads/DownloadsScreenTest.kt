package app.laststream.ui.screens.downloads

import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.demo.DemoDownloads
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadMatch
import app.laststream.core.model.DownloadState
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StorageSpace
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.DownloadsRepository
import app.laststream.core.repo.SourceRepository
import app.laststream.ui.App
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceHandoff
import app.laststream.ui.shell.CaptureGraph
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runTest
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class DownloadsScreenTest {

    private class FakeDownloadsRepo(initial: List<DownloadItem>) : DownloadsRepository {
        val state = MutableStateFlow(initial)
        val actions = mutableListOf<Pair<String, DownloadAction>>()
        override val items: StateFlow<List<DownloadItem>> = state

        override suspend fun enqueue(request: PlayRequest, source: StreamSource): Result<Unit> = Result.success(Unit)
        override suspend fun apply(id: String, action: DownloadAction): Result<Unit> {
            actions += id to action
            return Result.success(Unit)
        }

        override fun offlineSource(request: PlayRequest): StreamSource? =
            state.value.firstOrNull { it.title.id == request.title.id && it.state == DownloadState.Done }?.let {
                StreamSource("offline#${it.id}", it.title.title, "C:\\Downloads\\${it.id}.mkv", "Hors ligne", it.match.quality, it.bytesTotal)
            }

        override suspend fun space(): StorageSpace = StorageSpace(used = 6_400_000_000L, available = 184_000_000_000L)
    }

    @Test
    fun enqueueBestIgnoreHlsEtPrendMeilleurFluxDirect() = runTest {
        val demo = DemoGraph()
        val req = PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix"))
        var enqueued: StreamSource? = null
        val hls = StreamSource("hls", "4K HLS", "https://cdn.test/live.m3u8", "Addon", "2160p", score = 900.0)
        val direct = StreamSource("mkv", "1080p MKV", "https://cdn.test/matrix.mkv", "Real-Debrid", "1080p", 4_200_000_000L, score = 500.0, filename = "Matrix.1080p.mkv")
        val graph = object : AppGraph by demo {
            override val sources = object : SourceRepository {
                override suspend fun streams(request: PlayRequest): List<StreamSource> = listOf(hls, direct)
            }
            override val downloads = object : DownloadsRepository by DemoDownloads(emptyList()) {
                override suspend fun enqueue(request: PlayRequest, source: StreamSource): Result<Unit> {
                    enqueued = source
                    return Result.success(Unit)
                }
            }
        }
        assertTrue(enqueueBest(graph, req).isSuccess)
        assertEquals("mkv", enqueued?.id)
    }

    @Test
    fun ecranTelechargementsEnCoursEtTermineAvecCapture() = runDesktopComposeUiTest(1440, 900) {
        Strings.current = Strings.fr
        val t = SourcesText.of("fr")
        val running = DownloadItem(
            id = "movie:438631",
            title = TitleSummary("438631", MediaType.Movie, "Dune : Deuxième Partie", year = 2024),
            state = DownloadState.Running,
            bytesDone = 2_680_000_000L,
            bytesTotal = 4_200_000_000L,
            filename = "Dune.Part.Two.2024.2160p.WEB-DL.FRENCH.mkv",
            order = 0,
            match = DownloadMatch("Dune.Part.Two.2024.2160p.WEB-DL.FRENCH.mkv", 4_200_000_000L, "Real-Debrid", "4K", "fr"),
        )
        val queued = DownloadItem(
            id = "tv:1399:1:3",
            title = TitleSummary("1399", MediaType.Series, "La Côte des Murmures", year = 2023),
            season = 1,
            episode = 3,
            state = DownloadState.Pending,
            bytesDone = 0L,
            estimatedSize = 1_850_000_000L,
            order = 1,
            match = DownloadMatch("La.Cote.S01E03.1080p.mkv", 1_850_000_000L, "Plex", "1080p", "fr"),
        )
        val done = DownloadItem(
            id = "movie:603",
            title = TitleSummary("603", MediaType.Movie, "Matrix", year = 1999),
            state = DownloadState.Done,
            bytesDone = 3_720_000_000L,
            bytesTotal = 3_720_000_000L,
            filename = "The.Matrix.1999.1080p.MULTI.mkv",
            updatedAt = 2_000L,
            match = DownloadMatch("The.Matrix.1999.1080p.MULTI.mkv", 3_720_000_000L, "Real-Debrid", "1080p", "multi"),
        )
        val fakeRepo = FakeDownloadsRepo(listOf(running, queued, done))
        val base = CaptureGraph(null, CaptureGraph.Initial.Profile)
        val graph = object : AppGraph by base {
            override val downloads: DownloadsRepository = fakeRepo
        }

        setContent { App(Platform.Desktop, graph, initialRoute = Route.Downloads) }
        waitForIdle()

        onNodeWithText("Dune : Deuxième Partie").assertIsDisplayed()
        onNodeWithText("${app.laststream.core.model.DownloadFormat.percent(running)} %").assertIsDisplayed()
        onNodeWithText("La Côte des Murmures").assertIsDisplayed()
        onNodeWithText("Matrix").assertIsDisplayed()

        val captureDir = File(System.getProperty("screens.out") ?: "build/screens").apply { mkdirs() }
        val out = File(captureDir, "downloads-screen.png")
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", out)
        assertTrue(out.length() > 0L)

        // Pause sur le téléchargement actif.
        onNodeWithText(t.pauseAction).performClick()
        waitForIdle()
        assertEquals(listOf<Pair<String, DownloadAction>>("movie:438631" to DownloadAction.Pause), fakeRepo.actions)

        // Lecture hors ligne : DownloadActions transmet la source hors ligne dans SourceHandoff avant d'ouvrir le lecteur.
        var played: PlayRequest? = null
        DownloadActions(fakeRepo, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined)) { played = it }.play(done)
        assertEquals(PlayRequest(done.title), played)
        val handoff = SourceHandoff.take(PlayRequest(done.title))
        assertNotNull(handoff)
        assertEquals("offline#movie:603", handoff.second)
    }
}
