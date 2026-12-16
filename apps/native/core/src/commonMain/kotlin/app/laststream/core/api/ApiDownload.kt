package app.laststream.core.api

import app.laststream.core.api.ApiClient.Companion.DOWNLOAD_CHUNK
import app.laststream.core.api.ApiClient.Companion.DOWNLOAD_IDLE_MS
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.utils.io.ByteReadChannel
import io.ktor.utils.io.readAvailable
import kotlinx.coroutines.CancellationException

/**
 * Téléchargement d'un flux depuis l'appareil (jamais par un relais serveur), à partir de l'octet [from] (`Range`).
 * [onHead] reçoit le statut, `Content-Range` et `Content-Length` ; [onChunk] chaque morceau lu, dans l'ordre.
 */
suspend fun ApiClient.download(
    url: String,
    headers: Map<String, String>,
    from: Long,
    onHead: suspend (status: Int, contentRange: String?, contentLength: Long?) -> Unit,
    onChunk: suspend (ByteArray, Int) -> Unit,
) {
    // Une erreur levée par l'appelant (stockage plein, plage refusée) remonte telle quelle ; les autres sont réseau.
    var callerError: Throwable? = null
    suspend fun <T> caller(block: suspend () -> T): T = try { block() } catch (e: Throwable) { callerError = e; throw e }
    try {
        http.prepareGet(url) {
            headers.forEach { (k, v) -> header(k, v) }
            if (from > 0) header("Range", "bytes=$from-")
            timeout { requestTimeoutMillis = Long.MAX_VALUE; socketTimeoutMillis = DOWNLOAD_IDLE_MS }
        }.execute { res ->
            caller { onHead(res.status.value, res.headers["content-range"], res.headers["content-length"]?.toLongOrNull()) }
            if (res.status.value !in 200..299) return@execute
            pump(res.bodyAsChannel()) { b, n -> caller { onChunk(b, n) } }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        throw callerError ?: (e as? ApiException) ?: ApiException(ApiException.NETWORK, cause = e)
    }
}

/** Lit [channel] jusqu'au bout, morceau par morceau. */
private suspend fun pump(channel: ByteReadChannel, onChunk: suspend (ByteArray, Int) -> Unit) {
    val buf = ByteArray(DOWNLOAD_CHUNK)
    while (true) {
        val n = channel.readAvailable(buf, 0, buf.size)
        if (n < 0) break
        if (n > 0) onChunk(buf, n)
    }
}
