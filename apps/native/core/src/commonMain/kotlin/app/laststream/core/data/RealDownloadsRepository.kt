package app.laststream.core.data

import app.laststream.core.api.ApiException
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.Downloads
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.StorageSpace
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.DownloadsRepository
import app.laststream.core.repo.Settings
import app.laststream.core.repo.SourceListRepository
import app.laststream.core.repo.SourceRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * Téléchargements réels (apps/web/src/downloads/manager.ts) : index persisté sans aucun lien, file lancée dans l'ordre
 * choisi ([concurrency] transferts à la fois), reprise par `Range` là où le fichier s'est arrêté, nouvel essai après une
 * coupure. Le lien est retrouvé au moment de télécharger ([resolve] : sources du titre) et lu directement depuis
 * l'appareil par [transfer] : jamais de relais serveur, jamais enregistré.
 */
class RealDownloadsRepository(
    private val settings: Settings,
    private val store: DownloadStore,
    private val transfer: DownloadTransfer,
    private val resolve: suspend (PlayRequest) -> List<StreamSource>,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val concurrency: Int = 1,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) : DownloadsRepository {
    private val json = Json { ignoreUnknownKeys = true }
    private val ser = ListSerializer(DownloadItem.serializer())
    private val state = MutableStateFlow(load())
    private val jobs = mutableMapOf<String, Job>()

    override val items: StateFlow<List<DownloadItem>> = state.asStateFlow()

    init {
        schedule()
    }

    /** Index enregistré ; un transfert interrompu par la fermeture de l'app repart en file. */
    private fun load(): List<DownloadItem> = runCatching { settings.get(KEY)?.let { json.decodeFromString(ser, it) } }.getOrNull().orEmpty()
        .map { if (it.state == DownloadState.Running) it.copy(state = DownloadState.Pending) else it }

    private fun persist() = settings.set(KEY, json.encodeToString(ser, state.value))

    private fun edit(id: String, persist: Boolean = true, f: (DownloadItem) -> DownloadItem) {
        state.update { list -> list.map { if (it.id == id) f(it) else it } }
        if (persist) persist()
    }

    private fun item(id: String): DownloadItem? = state.value.firstOrNull { it.id == id }

    /** Lance les premiers de la file dans la limite de [concurrency]. */
    private fun schedule() {
        for (next in Downloads.toStart(state.value, concurrency)) {
            edit(next.id) { Downloads.transition(it, DownloadState.Running, clock()) }
            jobs[next.id] = scope.launch { run(next.id) }
        }
    }

    private suspend fun run(id: String) {
        val outcome = try {
            download(id)
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: DownloadStoreException) {
            if (e.code == "store_full") DownloadErrorCode.StoreFull else DownloadErrorCode.StoreFailed
        } catch (e: DownloadFailure) {
            e.code
        } catch (e: ApiException) {
            if (e.code == ApiException.NETWORK) DownloadErrorCode.Network else DownloadErrorCode.ResolveFailed
        }
        jobs.remove(id)
        finish(id, outcome)
        schedule()
    }

    private suspend fun finish(id: String, error: DownloadErrorCode?) {
        val cur = item(id)?.takeIf { it.state == DownloadState.Running } ?: return
        if (error == null) return edit(id) { Downloads.transition(it, DownloadState.Done, clock()).copy(attempts = 0) }
        val attempts = cur.attempts + 1
        if (Downloads.retryable(error, attempts)) {
            edit(id) { Downloads.transition(it, DownloadState.Pending, clock()).copy(attempts = attempts) }
            pause(RETRY_BASE_MS shl (attempts - 1).coerceAtMost(4))
        } else {
            edit(id) { Downloads.transition(it, DownloadState.Error, clock(), error).copy(attempts = attempts) }
        }
    }

    private suspend fun download(id: String) {
        val cur = item(id) ?: return
        val request = PlayRequest(cur.title, cur.season, cur.episode)
        val stream = Downloads.pick(resolve(request), cur.match) ?: throw DownloadFailure(DownloadErrorCode.ResolveFailed)
        val name = localName(cur)
        var lastSaved = 0L
        transfer.fetch(stream, name) { done, total ->
            edit(id, persist = done - lastSaved >= SAVE_EVERY_BYTES) { it.copy(bytesDone = done, bytesTotal = total ?: it.bytesTotal, updatedAt = clock()) }
            if (done - lastSaved >= SAVE_EVERY_BYTES) lastSaved = done
        }
    }

    private fun localName(it: DownloadItem): String = Downloads.fileNameOf(it.id, Downloads.containerOf(it.match.filename ?: it.filename))

    override suspend fun enqueue(request: PlayRequest, source: StreamSource): Result<Unit> = runCatching {
        val id = Downloads.idOf(request.title, request.season, request.episode)
        if (item(id) != null) return@runCatching
        val now = clock()
        val order = (state.value.mapNotNull { it.order }.maxOrNull() ?: -1) + 1
        val fresh = DownloadItem(
            id, request.title, request.season, request.episode, estimatedSize = source.sizeBytes, filename = source.filename,
            createdAt = now, updatedAt = now, order = order, match = Downloads.matchOf(source),
        )
        state.update { it + fresh }
        persist()
        schedule()
    }

    override suspend fun apply(id: String, action: DownloadAction): Result<Unit> = runCatching {
        val cur = item(id) ?: throw NoSuchElementException(id)
        when (action) {
            DownloadAction.Pause -> if (cur.state == DownloadState.Pending || cur.state == DownloadState.Running) {
                jobs.remove(id)?.cancel()
                edit(id) { it.copy(state = DownloadState.Paused, updatedAt = clock()) }
            }
            DownloadAction.Resume -> if (cur.state == DownloadState.Paused || cur.state == DownloadState.Error) {
                edit(id) { Downloads.transition(it, DownloadState.Pending, clock()).copy(attempts = 0) }
            }
            DownloadAction.Remove -> {
                jobs.remove(id)?.cancel()
                store.remove(localName(cur))
                state.update { list -> list.filter { it.id != id } }
                persist()
            }
            is DownloadAction.Move -> Downloads.move(state.value, id, action.by)?.let { state.value = it; persist() }
            DownloadAction.Top -> Downloads.move(state.value, id, 0, top = true)?.let { state.value = it; persist() }
        }
        schedule()
    }

    override fun offlineSource(request: PlayRequest): StreamSource? {
        val id = Downloads.idOf(request.title, request.season, request.episode)
        val done = item(id)?.takeIf { it.state == DownloadState.Done } ?: return null
        val name = localName(done)
        if (store.size(name) <= 0) return null
        return StreamSource("offline#$id", done.filename ?: done.title.title, store.pathOf(name), OFFLINE, done.match.quality, done.bytesTotal, filename = done.filename)
    }

    override suspend fun space(): StorageSpace = store.usage().let { (used, free) -> StorageSpace(used, free) }

    companion object {
        const val KEY = "laststream.downloads.v1"
        const val OFFLINE = "Hors ligne"
        const val SAVE_EVERY_BYTES = 8L * 1024 * 1024
        const val RETRY_BASE_MS = 2_000L

        /** Flux d'un titre au moment de télécharger : la médiathèque et les extensions, comme pour la lecture. */
        fun resolverOf(sources: SourceRepository, list: SourceListRepository): suspend (PlayRequest) -> List<StreamSource> = { req ->
            val owned = runCatching { list.ownedStreams(req) }.rethrowCancellation().getOrNull().orEmpty()
            val addons = runCatching { sources.streams(req) }.rethrowCancellation().getOrNull().orEmpty()
            PlaybackPolicy.combine(owned, addons)
        }
    }
}

/** Échec d'un transfert, avec sa raison. */
class DownloadFailure(val code: DownloadErrorCode) : Exception(code.name)
