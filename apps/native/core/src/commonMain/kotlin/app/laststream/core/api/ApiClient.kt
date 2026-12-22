package app.laststream.core.api

import io.ktor.client.HttpClient
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.URLBuilder
import io.ktor.http.appendPathSegments
import io.ktor.http.content.TextContent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Client HTTP de services/core :
 * - `/user/…` : comptes, profils, bibliothèque, progression (jeton `Authorization: Bearer`, `X-Profile-Token` pour un profil
 *   déverrouillé par PIN) ;
 * - `/{config}/lt/…` : TMDB en liste blanche, top 10, fiches, épisodes (cache 10 min, 6 requêtes en vol, 429 retentés) ;
 * - `/{config}/stream/…` : sources d'un titre ;
 * - URL d'extensions Stremio interrogées directement par l'appareil (repli `deviceFetch`), sans aucun en-tête de compte.
 * Toute erreur devient une `ApiException`.
 */
class ApiClient(
    engine: HttpClientEngine,
    val base: String,
    private val session: SessionStore,
    responses: Int = 256,
    requests: Int = MAX_IN_FLIGHT,
    clock: () -> Long = ::systemNowMillis,
) {
    val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

    internal val http = HttpClient(engine) {
        expectSuccess = false
        install(HttpTimeout) {
            requestTimeoutMillis = LT_TIMEOUT_MS
            connectTimeoutMillis = 10_000
        }
    }
    private val ltSlots = Semaphore(requests)
    private val cache = ResponseCache(clock, maxEntries = responses)

    /** Appelé quand le serveur refuse la session (401 `unauthorized`) : l'app revient à l'écran de connexion. */
    var onUnauthorized: () -> Unit = {}

    // ---------- /user ----------

    /** Appel `/user{path}` décodé avec `ser`. */
    suspend fun <T> user(
        path: String,
        ser: KSerializer<T>,
        method: HttpMethod = HttpMethod.Get,
        body: JsonElement? = null,
        profileId: String? = null,
        anonymous: Boolean = false,
        headers: Map<String, String> = emptyMap(),
    ): T {
        val el = userRaw(path, method, body, profileId, anonymous, headers)
            ?: throw ApiException(ApiException.INVALID_RESPONSE)
        return runCatching { json.decodeFromJsonElement(ser, el) }.getOrElse { throw ApiException(ApiException.INVALID_RESPONSE, cause = it) }
    }

    /** Appel `/user{path}` dont la réponse est ignorée (204 attendu). */
    suspend fun userUnit(
        path: String,
        method: HttpMethod,
        body: JsonElement? = null,
        profileId: String? = null,
        anonymous: Boolean = false,
        headers: Map<String, String> = emptyMap(),
    ) {
        userRaw(path, method, body, profileId, anonymous, headers)
    }

    fun <T> encode(ser: KSerializer<T>, value: T): JsonElement = json.encodeToJsonElement(ser, value)

    // ---------- /party ----------

    /** Appel `/party{path}` (salons de visionnage), mêmes en-têtes que `/user`, décodé avec `ser`. */
    suspend fun <T> party(
        path: String,
        ser: KSerializer<T>,
        method: HttpMethod = HttpMethod.Get,
        body: JsonElement? = null,
        profileId: String? = null,
        headers: Map<String, String> = emptyMap(),
    ): T {
        val el = userRaw(path, method, body, profileId, false, headers, prefix = "/party")
            ?: throw ApiException(ApiException.INVALID_RESPONSE)
        return runCatching { json.decodeFromJsonElement(ser, el) }.getOrElse { throw ApiException(ApiException.INVALID_RESPONSE, cause = it) }
    }

    /** Appel `/party{path}` dont la réponse est ignorée. */
    suspend fun partyUnit(path: String, method: HttpMethod, body: JsonElement? = null, profileId: String? = null, headers: Map<String, String> = emptyMap()) {
        userRaw(path, method, body, profileId, false, headers, prefix = "/party")
    }

    /** POST `/remote/pair` : ouvre un appairage de télécommande pour cet écran, avec le compte connecté. */
    suspend fun remotePair(): JsonObject =
        userRaw("/pair", HttpMethod.Post, null, null, false, emptyMap(), prefix = "/remote") as? JsonObject
            ?: throw ApiException(ApiException.INVALID_RESPONSE)

    private suspend fun userRaw(
        path: String,
        method: HttpMethod,
        body: JsonElement?,
        profileId: String?,
        anonymous: Boolean,
        extra: Map<String, String>,
        prefix: String = "/user",
    ): JsonElement? {
        val all = buildMap {
            put("accept", "application/json")
            val s = session.current
            if (!anonymous && s != null) put("authorization", "Bearer " + s.token)
            if (profileId != null) session.validProfileToken(profileId)?.let { put("x-profile-token", it) }
            putAll(extra)
        }
        val res = send(base.trimEnd('/') + prefix + path, method, body, all, USER_TIMEOUT_MS)
        val text = res.bodyAsText()
        if (res.status.value == 204) return null
        val parsed = if (text.isBlank()) null else runCatching { json.parseToJsonElement(text) }.getOrNull()
        if (res.status.value !in 200..299) {
            val err = errorOf(res, parsed)
            if (err.isUnauthorized && !anonymous) onUnauthorized()
            throw err
        }
        return parsed
    }

    // ---------- /config ----------

    /** Config par défaut d'un compte neuf (POST /config/encode avec une config vide), comme `ensureDefaultConfig` du web. */
    suspend fun encodeDefaultConfig(): String {
        val res = send(base.trimEnd('/') + "/config/encode", HttpMethod.Post, JsonObject(emptyMap()), mapOf("accept" to "application/json"), LT_TIMEOUT_MS)
        val parsed = parseOrThrow(res)
        return (parsed as? JsonObject)?.str("config") ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }

    /** Configuration du compte décodée (secrets masqués `{set:true}`), null si le serveur ne la décode pas. */
    suspend fun decodeConfig(config: String): JsonObject? {
        val body = JsonObject(mapOf("config" to JsonPrimitive(config)))
        val res = send(base.trimEnd('/') + "/config/decode", HttpMethod.Post, body, mapOf("accept" to "application/json"), STREAM_TIMEOUT_MS)
        return parseOrThrow(res) as? JsonObject
    }

    /** Chiffre [config] ; avec [previous], le serveur garde les secrets laissés masqués (POST /config/encode). */
    suspend fun encodeConfig(config: JsonObject, previous: String?): String {
        val body = if (previous.isNullOrBlank()) config else JsonObject(mapOf("previous" to JsonPrimitive(previous), "config" to config))
        val res = send(base.trimEnd('/') + "/config/encode", HttpMethod.Post, body, mapOf("accept" to "application/json"), LT_TIMEOUT_MS)
        return (parseOrThrow(res) as? JsonObject)?.str("config") ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }

    // ---------- /{config}/lt ----------

    /** GET `/{config}/lt/{path}` (mis en cache). Les paramètres nuls sont omis. */
    suspend fun lt(path: String, params: Map<String, String?> = emptyMap()): JsonElement {
        val url = configUrl(listOf("lt") + path.split('/').filter { it.isNotEmpty() }, params)
        return cache.resolve(url) { ltSlots.withPermit { getWithRetry(url, LT_TIMEOUT_MS) } }
    }

    /**
     * POST `/{config}/lt/{path}`, jamais mis en cache côté appareil, comme `postLt` du web : recherche d'une réplique dans
     * les sous-titres (`/lt/quote`, mise en cache par le serveur), envoi de repères de saut à lastAddon (`/lt/skip/submit`).
     * Réponse JSON, null si le corps est vide.
     */
    suspend fun ltPost(path: String, body: JsonElement, timeoutMs: Long = LT_TIMEOUT_MS): JsonElement? {
        val url = configUrl(listOf("lt") + path.split('/').filter { it.isNotEmpty() }, emptyMap())
        val res = ltSlots.withPermit { send(url, HttpMethod.Post, body, mapOf("accept" to "application/json"), timeoutMs) }
        val text = res.bodyAsText()
        val parsed = if (text.isBlank()) null else runCatching { json.parseToJsonElement(text) }.getOrNull()
        if (res.status.value !in 200..299) throw errorOf(res, parsed)
        return parsed
    }

    /** Adresse `/{config}/lt/{path}` (relais HLS signé des chaînes TV, lu directement par le lecteur). */
    fun ltUrl(path: String, params: Map<String, String?> = emptyMap()): String =
        configUrl(listOf("lt") + path.split('/').filter { it.isNotEmpty() }, params)

    /** GET `/{config}/lt/{path}` sans cache (nouveautés des chaînes suivies : relues à chaque visite). */
    suspend fun ltFresh(path: String, params: Map<String, String?> = emptyMap(), timeoutMs: Long = LT_TIMEOUT_MS): JsonElement =
        ltSlots.withPermit { getWithRetry(ltUrl(path, params), timeoutMs) }

    /** GET `{base}/{path}` hors configuration (`/flags`) ; null si le serveur ne connaît pas la route (404). */
    suspend fun rootOrNull(path: String): JsonElement? {
        val res = send(base.trimEnd('/') + "/" + path.trimStart('/'), HttpMethod.Get, null, mapOf("accept" to "application/json"), USER_TIMEOUT_MS)
        if (res.status.value == 404) return null
        return parseOrThrow(res)
    }

    /** GET `/{config}/stream/{kind}/{id}.json` : sources d'un film (`movie`, `tt…`) ou d'un épisode (`series`, `tt…:s:e`). */
    suspend fun streams(kind: String, id: String): JsonObject {
        val url = configUrl(listOf("stream", kind, "$id.json"), emptyMap())
        return getWithRetry(url, STREAM_TIMEOUT_MS) as? JsonObject ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }

    /** URL d'une extension Stremio, interrogée directement depuis l'appareil (jamais par le serveur). */
    suspend fun external(url: String, timeoutMs: Long = DEVICE_FETCH_TIMEOUT_MS): JsonElement {
        val res = send(url, HttpMethod.Get, null, mapOf("accept" to "application/json"), timeoutMs)
        return parseOrThrow(res)
    }

    /**
     * Texte brut d'une URL externe (fichier de sous-titres, playlist M3U du réseau local ou d'Internet), téléchargé par
     * l'appareil, sans en-tête de compte.
     */
    suspend fun externalText(url: String, timeoutMs: Long = DEVICE_FETCH_TIMEOUT_MS): String {
        val res = send(url, HttpMethod.Get, null, emptyMap(), timeoutMs)
        if (res.status.value !in 200..299) throw ApiException("http_${res.status.value}", res.status.value)
        return res.bodyAsText()
    }

    /** GET public `{base}{path}` sans en-tête de compte (catalogue des avatars `/avatars/…`). */
    suspend fun publicJson(path: String): JsonElement {
        val res = send(base.trimEnd('/') + path, HttpMethod.Get, null, mapOf("accept" to "application/json"), USER_TIMEOUT_MS)
        return parseOrThrow(res)
    }

    /**
     * Appel d'un service tiers depuis l'appareil (Plex, Jellyfin, Emby, débrideur), sans aucun en-tête de compte
     * Laststream. Réponse JSON, null si vide ; erreur HTTP : `ApiException("http_<code>")`.
     */
    suspend fun thirdParty(
        url: String,
        method: HttpMethod = HttpMethod.Get,
        headers: Map<String, String> = emptyMap(),
        body: JsonElement? = null,
        timeoutMs: Long = DEVICE_FETCH_TIMEOUT_MS,
    ): JsonElement? {
        val res = send(url, method, body, mapOf("accept" to "application/json") + headers, timeoutMs)
        val text = res.bodyAsText()
        if (res.status.value !in 200..299) throw ApiException("http_${res.status.value}", res.status.value)
        return if (text.isBlank()) null else runCatching { json.parseToJsonElement(text) }.getOrElse { throw ApiException(ApiException.INVALID_RESPONSE, res.status.value) }
    }

    suspend fun clearCache() = cache.clear()

    fun close() = http.close()

    // ---------- interne ----------

    private fun configUrl(segments: List<String>, params: Map<String, String?>): String {
        val config = session.current?.config?.takeIf { it.isNotBlank() } ?: throw ApiException("not_configured")
        return URLBuilder(base.trimEnd('/')).apply {
            appendPathSegments(listOf(config) + segments)
            params.forEach { (k, v) -> if (v != null) parameters.append(k, v) }
        }.buildString()
    }

    private suspend fun getWithRetry(url: String, timeoutMs: Long): JsonElement {
        var res = send(url, HttpMethod.Get, null, mapOf("accept" to "application/json"), timeoutMs)
        var attempt = 0
        while (res.status.value == 429 && attempt < 3) {
            // Trop de requêtes : délai annoncé (10 s au plus), sinon 1,5 s, 3 s, 6 s.
            val retry = res.headers["retry-after"]?.toLongOrNull()
            delay(if (retry != null && retry > 0) minOf(retry, 10) * 1000 else 1500L shl attempt)
            attempt++
            res = send(url, HttpMethod.Get, null, mapOf("accept" to "application/json"), timeoutMs)
        }
        return parseOrThrow(res)
    }

    private suspend fun parseOrThrow(res: HttpResponse): JsonElement {
        val text = res.bodyAsText()
        val parsed = runCatching { json.parseToJsonElement(text) }.getOrNull()
        if (res.status.value !in 200..299) throw errorOf(res, parsed)
        return parsed ?: throw ApiException(ApiException.INVALID_RESPONSE, res.status.value)
    }

    private fun errorOf(res: HttpResponse, body: JsonElement?): ApiException {
        val code = ((body as? JsonObject)?.get("error") as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?: "http_${res.status.value}"
        val retry = res.headers["retry-after"]?.toIntOrNull()?.takeIf { it > 0 }
        return ApiException(code, res.status.value, retry)
    }

    private suspend fun send(url: String, method: HttpMethod, body: JsonElement?, headers: Map<String, String>, timeoutMs: Long): HttpResponse =
        try {
            http.request(url) {
                this.method = method
                headers.forEach { (k, v) -> header(k, v) }
                timeout { requestTimeoutMillis = timeoutMs }
                if (body != null) setBody(TextContent(json.encodeToString(JsonElement.serializer(), body), ContentType.Application.Json))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException) {
            throw e
        } catch (e: Exception) {
            throw ApiException(ApiException.NETWORK, cause = e)
        }

    companion object {
        /** Le serveur limite les GET /lt à 120/min/IP : peu de requêtes en vol. */
        const val MAX_IN_FLIGHT = 6
        const val USER_TIMEOUT_MS = 10_000L
        const val LT_TIMEOUT_MS = 20_000L
        const val STREAM_TIMEOUT_MS = 30_000L
        /** Les extensions répondent souvent en 3 à 10 s (scraping). */
        const val DEVICE_FETCH_TIMEOUT_MS = 15_000L
        /** Téléchargement : coupure si rien n'arrive pendant 30 s. */
        const val DOWNLOAD_IDLE_MS = 30_000L
        const val DOWNLOAD_CHUNK = 64 * 1024
    }
}
