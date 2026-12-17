package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.DownloadHead
import app.laststream.core.api.download
import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.Downloads
import app.laststream.core.model.StreamSource

/**
 * Un transfert (apps/web/src/downloads/transfer.ts) : reprise par `Range` à la taille du fichier local, validation de
 * `Content-Range`, rejet d'une page HTML d'erreur, redémarrage à zéro si le serveur renvoie le fichier entier. Le lien
 * vient directement de l'extension ou du serveur de médias : l'appareil le lit lui-même, sans relais.
 */
class DownloadTransfer(private val api: ApiClient, private val store: DownloadStore) {

    /** Télécharge [stream] dans le fichier local [name] ; [onProgress] reçoit (octets écrits, taille totale). */
    suspend fun fetch(stream: StreamSource, name: String, onProgress: (Long, Long?) -> Unit) {
        val from = store.size(name)
        var offset = from
        var total: Long? = null
        var reported = from
        val streamed = store as? StreamedDownloadStore
        var sink: DownloadSink? = null
        try {
            api.download(stream.url, stream.headers, from, onHead = { h ->
                total = head(h, from, name)
                if (h.status == 200) offset = 0
                onProgress(offset, total)
            }) { buf, n ->
                if (streamed != null) {
                    val out = sink ?: streamed.open(name).also { sink = it }
                    out.append(buf, n)
                } else {
                    store.append(name, buf, n)
                }
                offset += n
                if (offset - reported >= Downloads.PROGRESS_BYTES) {
                    reported = offset
                    onProgress(offset, total)
                }
            }
            sink?.close()
            sink = null
        } finally {
            try {
                sink?.close()
            } catch (_: Throwable) {
                // La fermeture de secours ne masque pas l'erreur ou l'annulation d'origine.
            }
        }
        onProgress(offset, total)
        val t = total
        if (t != null && offset < t) throw ApiException(ApiException.NETWORK)
        if (offset == 0L && t != 0L) throw ApiException(ApiException.NETWORK)
    }

    /** Taille totale d'après la réponse, ou l'échec qu'elle annonce. */
    private fun head(h: DownloadHead, from: Long, name: String): Long? = when (h.status) {
        200 -> headFull(h, from, name)
        206 -> headPartial(h, from)
        416 -> headUnsatisfied(h, from)
        else -> throw errorForStatus(h.status)
    }

    private fun headFull(h: DownloadHead, from: Long, name: String): Long? {
        if (isHtml(h.contentType)) throw DownloadFailure(DownloadErrorCode.LinkExpired)
        if (from > 0) store.truncate(name)
        return h.contentLength
    }

    private fun headPartial(h: DownloadHead, from: Long): Long? {
        if (isHtml(h.contentType)) throw DownloadFailure(DownloadErrorCode.LinkExpired)
        if (Downloads.startOf(h.contentRange) != from) throw DownloadFailure(DownloadErrorCode.RangeMismatch)
        return Downloads.totalOf(h.contentRange) ?: h.contentLength?.let { from + it }
    }

    private fun headUnsatisfied(h: DownloadHead, from: Long): Long {
        if (from <= 0) throw DownloadFailure(DownloadErrorCode.Content)
        val exact = unsatisfiedTotal(h.contentRange)
        if (exact != null && exact != from) throw DownloadFailure(DownloadErrorCode.RangeMismatch)
        return from
    }

    private fun errorForStatus(status: Int): Exception = when {
        status == 401 || status == 403 || status == 410 -> DownloadFailure(DownloadErrorCode.LinkExpired)
        status == 429 || status >= 500 -> ApiException(ApiException.NETWORK, status)
        else -> DownloadFailure(DownloadErrorCode.Content)
    }

    companion object {
        private val UNSATISFIED_RANGE = Regex("^bytes\\s+\\*/(\\d+)$", RegexOption.IGNORE_CASE)

        private fun isHtml(contentType: String?): Boolean =
            contentType?.contains("text/html", ignoreCase = true) == true

        private fun unsatisfiedTotal(contentRange: String?): Long? =
            contentRange?.let { UNSATISFIED_RANGE.find(it.trim())?.groupValues?.get(1)?.toLongOrNull() }
    }
}
