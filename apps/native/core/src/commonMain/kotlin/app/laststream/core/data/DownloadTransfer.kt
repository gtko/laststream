package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.download
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.Downloads
import app.laststream.core.model.StreamSource

/**
 * Un transfert (apps/web/src/downloads/transfer.ts) : reprise par `Range` à la taille du fichier local, validation de
 * `Content-Range`, redémarrage à zéro si le serveur renvoie le fichier entier. Le lien vient directement de l'extension
 * ou du serveur de médias : l'appareil le lit lui-même, sans relais.
 */
class DownloadTransfer(private val api: ApiClient, private val store: DownloadStore) {

    /** Télécharge [stream] dans le fichier local [name] ; [onProgress] reçoit (octets écrits, taille totale). */
    suspend fun fetch(stream: StreamSource, name: String, onProgress: (Long, Long?) -> Unit) {
        val from = store.size(name)
        var offset = from
        var total: Long? = null
        var reported = from
        api.download(stream.url, stream.headers, from, onHead = { status, range, length ->
            total = head(status, range, length, from, name)
            if (status == 200) offset = 0
            onProgress(offset, total)
        }) { buf, n ->
            store.append(name, buf, n)
            offset += n
            if (offset - reported >= Downloads.PROGRESS_BYTES) {
                reported = offset
                onProgress(offset, total)
            }
        }
        onProgress(offset, total)
        val t = total
        if (t != null && offset < t) throw ApiException(ApiException.NETWORK)
    }

    /** Taille totale d'après la réponse, ou l'échec qu'elle annonce. */
    private fun head(status: Int, range: String?, length: Long?, from: Long, name: String): Long? = when {
        status == 416 && from > 0 -> from
        status == 206 -> {
            if (Downloads.startOf(range) != from) throw DownloadFailure(DownloadErrorCode.RangeMismatch)
            Downloads.totalOf(range) ?: length?.let { from + it }
        }
        status == 200 -> {
            if (from > 0) store.truncate(name)
            length
        }
        status == 401 || status == 403 || status == 410 -> throw DownloadFailure(DownloadErrorCode.LinkExpired)
        status >= 500 -> throw ApiException(ApiException.NETWORK, status)
        else -> throw DownloadFailure(DownloadErrorCode.Content)
    }
}
