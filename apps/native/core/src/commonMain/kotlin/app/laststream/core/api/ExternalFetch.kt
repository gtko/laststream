package app.laststream.core.api

import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes

/**
 * Texte brut d'une URL externe (fichier de sous-titres, playlist M3U du réseau local ou d'Internet), téléchargé par
 * l'appareil, sans en-tête de compte.
 */
suspend fun ApiClient.externalText(url: String, timeoutMs: Long = ApiClient.DEVICE_FETCH_TIMEOUT_MS): String =
    externalBody(url, timeoutMs, accept = null) { it.bodyAsText() }

/** Octets d'une image externe (GIF animé d'une collection), sans en-tête de compte ; [maxBytes] au plus. */
suspend fun ApiClient.externalBytes(url: String, maxBytes: Int, timeoutMs: Long = ApiClient.DEVICE_FETCH_TIMEOUT_MS): ByteArray {
    val bytes = externalBody(url, timeoutMs, accept = "image/webp,image/gif,image/*") { it.readRawBytes() }
    if (bytes.size > maxBytes) throw ApiException(ApiException.INVALID_RESPONSE)
    return bytes
}
