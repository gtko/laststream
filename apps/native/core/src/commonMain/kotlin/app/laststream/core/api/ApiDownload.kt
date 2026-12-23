package app.laststream.core.api

import app.laststream.core.api.ApiClient.Companion.DOWNLOAD_CHUNK
import app.laststream.core.api.ApiClient.Companion.DOWNLOAD_IDLE_MS
import io.ktor.client.plugins.HttpTimeoutConfig
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.http.URLBuilder
import io.ktor.http.Url
import io.ktor.http.takeFrom
import io.ktor.utils.io.ByteReadChannel
import io.ktor.utils.io.readAvailable
import kotlinx.coroutines.CancellationException

/** En-têtes utiles de la réponse HTTP d'un téléchargement. */
data class DownloadHead(
    val status: Int,
    val contentRange: String?,
    val contentLength: Long?,
    val contentType: String? = null,
)

private const val MAX_REDIRECTS = 10
private const val DEFAULT_USER_AGENT = "Laststream"
private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
private val SENSITIVE_HEADERS = setOf("authorization", "cookie")

/**
 * Téléchargement d'un flux depuis l'appareil (jamais par un relais serveur), à partir de l'octet [from] (`Range`).
 * Suit les redirections 301/302/303/307/308 (y compris changement de schéma), sans limite de durée totale (seule
 * l'inactivité réseau expire au bout de [DOWNLOAD_IDLE_MS]).
 */
suspend fun ApiClient.download(
    url: String,
    headers: Map<String, String>,
    from: Long,
    onHead: suspend (DownloadHead) -> Unit,
    onChunk: suspend (ByteArray, Int) -> Unit,
) {
    // Une erreur levée par l'appelant (stockage plein, plage refusée) remonte telle quelle ; les autres sont réseau.
    var callerError: Throwable? = null
    suspend fun <T> caller(block: suspend () -> T): T = try { block() } catch (e: Throwable) { callerError = e; throw e }
    try {
        var currentUrl = url
        var currentHeaders = headers
        var hops = 0
        while (true) {
            var nextUrl: String? = null
            http.prepareGet(currentUrl) {
                applyDownloadHeaders(currentHeaders, from)
                timeout { requestTimeoutMillis = HttpTimeoutConfig.INFINITE_TIMEOUT_MS; socketTimeoutMillis = DOWNLOAD_IDLE_MS }
            }.execute { res ->
                val loc = res.headers["location"]
                if (res.status.value in REDIRECT_STATUSES && !loc.isNullOrBlank() && hops < MAX_REDIRECTS) {
                    nextUrl = resolveRedirectUrl(currentUrl, loc)
                    return@execute
                }
                val head = DownloadHead(
                    status = res.status.value,
                    contentRange = res.headers["content-range"],
                    contentLength = res.headers["content-length"]?.toLongOrNull(),
                    contentType = res.headers["content-type"],
                )
                caller { onHead(head) }
                if (res.status.value !in 200..299) return@execute
                pump(res.bodyAsChannel()) { b, n -> caller { onChunk(b, n) } }
            }
            val target = nextUrl ?: break
            currentHeaders = headersForRedirect(currentUrl, target, currentHeaders)
            currentUrl = target
            hops++
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        throw callerError ?: (e as? ApiException) ?: ApiException(ApiException.NETWORK, cause = e)
    }
}

private fun io.ktor.client.request.HttpRequestBuilder.applyDownloadHeaders(headers: Map<String, String>, from: Long) {
    var hasUserAgent = false
    for ((k, v) in headers) {
        if (k.equals("range", ignoreCase = true) && from > 0) continue
        if (k.equals("user-agent", ignoreCase = true)) hasUserAgent = true
        header(k, v)
    }
    if (!hasUserAgent) header("User-Agent", DEFAULT_USER_AGENT)
    if (from > 0) header("Range", "bytes=$from-")
}

internal fun resolveRedirectUrl(baseUrl: String, location: String): String {
    val trimmed = location.trim()
    return when {
        trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true) -> trimmed
        trimmed.startsWith("//") -> "${Url(baseUrl).protocol.name}:$trimmed"
        else -> URLBuilder(baseUrl).apply { takeFrom(trimmed) }.buildString()
    }
}

internal fun headersForRedirect(fromUrl: String, toUrl: String, headers: Map<String, String>): Map<String, String> {
    if (headers.isEmpty()) return headers
    val a = Url(fromUrl)
    val b = Url(toUrl)
    val sameOrigin = a.protocol == b.protocol && a.host.equals(b.host, ignoreCase = true) && a.port == b.port
    return if (sameOrigin) headers else headers.filterKeys { it.lowercase() !in SENSITIVE_HEADERS }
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
