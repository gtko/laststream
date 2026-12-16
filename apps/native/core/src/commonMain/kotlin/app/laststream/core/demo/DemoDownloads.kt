package app.laststream.core.demo

import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadMatch
import app.laststream.core.model.DownloadState
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StorageSpace
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.DownloadsRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Téléchargements de démonstration : un film terminé, un en cours, un en attente. Avec une [scope], l'avancement est
 * simulé (un transfert à la fois) ; sans, la file ne bouge que par les actions (tests).
 */
class DemoDownloads(titles: List<TitleSummary>, private val scope: CoroutineScope? = null, private val clock: () -> Long = { 0L }) : DownloadsRepository {
    private val state = MutableStateFlow(initial(titles))
    private var ticker: Job? = null

    override val items: StateFlow<List<DownloadItem>> = state.asStateFlow()

    init {
        startTicker()
    }

    private fun initial(titles: List<TitleSummary>): List<DownloadItem> {
        val gb = 1L shl 30
        return listOfNotNull(
            titles.getOrNull(1)?.let { DownloadItem(idOf(it, null, null), it, state = DownloadState.Done, bytesDone = 2 * gb, bytesTotal = 2 * gb, filename = "Sintel.2010.1080p.mkv", updatedAt = 1, match = DownloadMatch(quality = "1080p", origin = "Films libres")) },
            titles.getOrNull(2)?.let { DownloadItem(idOf(it, null, null), it, state = DownloadState.Running, bytesDone = 1_200_000_000, bytesTotal = 3 * gb, filename = "Tears.of.Steel.2012.2160p.mkv", order = 0, startedAt = 1, match = DownloadMatch(quality = "2160p", origin = "Films libres", language = "en")) },
            titles.getOrNull(3)?.let { DownloadItem(idOf(it, null, null), it, estimatedSize = 900_000_000, order = 1, match = DownloadMatch(quality = "720p", origin = "Films libres")) },
        )
    }

    private fun idOf(t: TitleSummary, season: Int?, episode: Int?): String {
        val base = (if (t.type == MediaType.Movie) "movie:" else "tv:") + t.id
        return if (season != null && episode != null) "$base:$season:$episode" else base
    }

    private fun startTicker() {
        val s = scope ?: return
        if (ticker?.isActive == true) return
        ticker = s.launch {
            while (isActive) {
                delay(TICK_MS)
                tick()
            }
        }
    }

    /** Un pas de la simulation : le transfert en cours avance, le suivant démarre quand il finit. */
    internal fun tick() {
        val list = state.value
        val running = list.firstOrNull { it.state == DownloadState.Running }
        state.value = if (running == null) {
            val next = list.filter { it.state == DownloadState.Pending }.minByOrNull { it.order ?: Int.MAX_VALUE } ?: return
            list.map { if (it.id == next.id) it.copy(state = DownloadState.Running, bytesTotal = it.bytesTotal ?: it.estimatedSize, startedAt = clock()) else it }
        } else {
            val total = running.bytesTotal ?: STEP
            val done = (running.bytesDone + STEP).coerceAtMost(total)
            list.map { if (it.id == running.id) it.copy(bytesDone = done, state = if (done >= total) DownloadState.Done else DownloadState.Running, updatedAt = clock()) else it }
        }
    }

    override suspend fun enqueue(request: PlayRequest, source: StreamSource): Result<Unit> {
        val id = idOf(request.title, request.season, request.episode)
        if (state.value.any { it.id == id }) return Result.success(Unit)
        val order = (state.value.mapNotNull { it.order }.maxOrNull() ?: -1) + 1
        state.value = state.value + DownloadItem(
            id, request.title, request.season, request.episode, estimatedSize = source.sizeBytes, filename = source.filename,
            createdAt = clock(), updatedAt = clock(), order = order,
            match = DownloadMatch(source.filename, source.sizeBytes, source.origin, source.quality, source.language),
        )
        startTicker()
        return Result.success(Unit)
    }

    override suspend fun apply(id: String, action: DownloadAction): Result<Unit> {
        val list = state.value
        val item = list.firstOrNull { it.id == id } ?: return Result.failure(NoSuchElementException(id))
        state.value = when (action) {
            DownloadAction.Remove -> list.filter { it.id != id }
            DownloadAction.Pause -> list.map { if (it.id == id && it.state != DownloadState.Done) it.copy(state = DownloadState.Paused) else it }
            DownloadAction.Resume -> list.map { if (it.id == id && it.state in RESUMABLE) it.copy(state = DownloadState.Pending, error = null) else it }
            is DownloadAction.Move -> reorder(list, item, action.by)
            DownloadAction.Top -> reorder(list, item, -list.size)
        }
        return Result.success(Unit)
    }

    private fun reorder(list: List<DownloadItem>, item: DownloadItem, by: Int): List<DownloadItem> {
        val queue = list.filter { it.state != DownloadState.Done }.sortedBy { it.order ?: Int.MAX_VALUE }.map { it.id }.toMutableList()
        val from = queue.indexOf(item.id)
        if (from < 0) return list
        queue.removeAt(from)
        queue.add((from + by).coerceIn(0, queue.size), item.id)
        return list.map { d -> queue.indexOf(d.id).takeIf { it >= 0 }?.let { d.copy(order = it) } ?: d }
    }

    override fun offlineSource(request: PlayRequest): StreamSource? {
        val id = idOf(request.title, request.season, request.episode)
        val item = state.value.firstOrNull { it.id == id && it.state == DownloadState.Done } ?: return null
        return StreamSource("offline#$id", item.filename ?: item.title.title, DEMO_FILE, "Hors ligne", item.match.quality, item.bytesTotal, filename = item.filename)
    }

    override suspend fun space(): StorageSpace = StorageSpace(used = state.value.sumOf { it.bytesDone }, available = 120L shl 30)

    private companion object {
        const val TICK_MS = 500L
        const val STEP = 40_000_000L
        val RESUMABLE = setOf(DownloadState.Paused, DownloadState.Error)
        const val DEMO_FILE = "https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv"
    }
}
