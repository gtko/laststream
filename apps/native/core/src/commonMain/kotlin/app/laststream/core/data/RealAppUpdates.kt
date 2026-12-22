package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.asObject
import app.laststream.core.api.download
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.str
import app.laststream.core.model.AppUpdate
import app.laststream.core.model.AppUpdateState
import app.laststream.core.repo.AppUpdates
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Ce que la plateforme sait faire d'un fichier de mise à jour. */
interface UpdateHost {
    /** Entrée du flux qui concerne cette plateforme : `android`, `windows`. */
    val channel: String
    /** Numéro installé, comparé à celui du flux. */
    val installed: String

    /** Repart d'un fichier vide ; [append] le remplit, [sha256] donne son empreinte. */
    fun begin()
    fun append(bytes: ByteArray, count: Int)
    fun sha256(): String

    /** Efface le fichier (téléchargement coupé ou empreinte fausse). */
    fun discard()

    /** Ouvre l'installeur du système sur le fichier. */
    fun launch()
}

/** Versions publiées avec les releases du dépôt (`native-latest.json`), téléchargées directement par l'appareil. */
class RealAppUpdates(private val api: ApiClient, private val host: UpdateHost) : AppUpdates {
    private val _state = MutableStateFlow<AppUpdateState>(AppUpdateState.None)
    override val state: StateFlow<AppUpdateState> = _state.asStateFlow()

    override suspend fun check() {
        if (_state.value is AppUpdateState.Downloading) return
        val feed = try {
            api.external(FEED).asObject
        } catch (_: ApiException) {
            return
        }
        val entry = feed?.obj(host.channel)
        val update = entry?.let {
            AppUpdate.of(it.str("build").orEmpty(), feed.str("version").orEmpty(), it.str("url").orEmpty(), it.str("sha256").orEmpty(), it.long("size") ?: 0)
        }
        _state.value = if (update != null && AppUpdate.isNewer(update.build, host.installed)) AppUpdateState.Available(update) else AppUpdateState.None
    }

    override suspend fun install() {
        val update = when (val s = _state.value) {
            is AppUpdateState.Available -> s.update
            is AppUpdateState.Failed -> s.update
            // Installeur refermé sans suite : on peut le rouvrir.
            is AppUpdateState.Installing -> s.update
            else -> return
        }
        _state.value = AppUpdateState.Downloading(update, 0)
        try {
            fetch(update)
            host.launch()
            _state.value = AppUpdateState.Installing(update)
        } catch (e: CancellationException) {
            host.discard()
            _state.value = AppUpdateState.Available(update)
            throw e
        } catch (_: Exception) {
            host.discard()
            _state.value = AppUpdateState.Failed(update)
        }
    }

    private suspend fun fetch(update: AppUpdate) {
        host.begin()
        var received = 0L
        api.download(
            update.url, emptyMap(), 0,
            onHead = { if (it.status !in 200..299) throw ApiException("http_${it.status}", it.status) },
            onChunk = { bytes, n ->
                received += n
                // Plus gros qu'annoncé : inutile d'aller au bout, l'empreinte serait fausse.
                if (received > update.bytes) throw ApiException(ApiException.INVALID_RESPONSE)
                host.append(bytes, n)
                _state.value = AppUpdateState.Downloading(update, (received * 100 / update.bytes).toInt())
            },
        )
        if (host.sha256() != update.sha256) throw ApiException(ApiException.INVALID_RESPONSE)
    }

    companion object {
        const val FEED = "https://github.com/gtko/laststream/releases/latest/download/native-latest.json"
    }
}
