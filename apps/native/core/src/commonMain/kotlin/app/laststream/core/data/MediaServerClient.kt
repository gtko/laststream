package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.long
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlexPin
import app.laststream.core.sources.IndexedTitle
import app.laststream.core.sources.JellyfinApi
import app.laststream.core.sources.JellyfinLogin
import app.laststream.core.sources.MediaFile
import app.laststream.core.sources.PlexApi
import app.laststream.core.sources.PlexServerInfo
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject

/**
 * Transport de la médiathèque, depuis l'appareil seulement (mediaServers/plex.ts, jellyfin.ts, debridLibrary.ts) : Plex
 * (code PIN, serveurs, inventaire, fichiers), Jellyfin et Emby (identifiants, inventaire, fichiers), vérification d'une
 * clé de débrideur. Les jetons ne sont jamais envoyés à Laststream.
 */
class MediaServerClient(private val api: ApiClient, private val deviceId: () -> String) {

    private suspend fun obj(url: String, headers: Map<String, String>, method: HttpMethod = HttpMethod.Get, body: JsonObject? = null, timeoutMs: Long = TIMEOUT_MS): JsonObject =
        api.thirdParty(url, method, headers, body, timeoutMs) as? JsonObject ?: throw ApiException(ApiException.INVALID_RESPONSE)

    // ---------- Plex ----------

    suspend fun plexPin(): PlexPin =
        PlexApi.pinOf(obj(PlexApi.PLEX_TV + "pins?strong=true", PlexApi.headers(deviceId()), HttpMethod.Post), deviceId())
            ?: throw ApiException(ApiException.INVALID_RESPONSE)

    /** Jeton une fois le code autorisé, null tant qu'il ne l'est pas ; `http_404` : code expiré. */
    suspend fun plexToken(pin: PlexPin): String? = PlexApi.tokenOf(obj(PlexApi.PLEX_TV + "pins/${pin.id}", PlexApi.headers(deviceId())))

    suspend fun plexServers(token: String): List<PlexServerInfo> =
        PlexApi.serversOf(api.thirdParty(PlexApi.PLEX_TV + "resources?includeHttps=1&includeRelay=1", headers = PlexApi.headers(deviceId(), token)) ?: JsonObject(emptyMap()), token)

    /** Première adresse du serveur qui répond depuis cet appareil, null si aucune. */
    suspend fun plexReachable(server: PlexServerInfo): String? {
        for (uri in server.uris) {
            val ok = runCatching { api.thirdParty("$uri/identity", headers = PlexApi.headers(deviceId(), server.token), timeoutMs = PROBE_MS) }
                .onFailure { if (it is CancellationException) throw it }.isSuccess
            if (ok) return uri
        }
        return null
    }

    /** Inventaire des bibliothèques Films et Séries d'un serveur Plex. */
    suspend fun plexScan(server: MediaServer): List<IndexedTitle> {
        val h = PlexApi.headers(deviceId(), server.token)
        val out = mutableListOf<IndexedTitle>()
        for ((key, type) in PlexApi.sectionsOf(obj(server.url + "/library/sections", h))) {
            var start = 0
            while (out.size < MAX_TITLES) {
                val page = PlexApi.metadataOf(obj(PlexApi.sectionPageUrl(server.url, key, start), h, timeoutMs = SCAN_MS))
                out += page.mapNotNull { PlexApi.titleOf(it, type) }
                if (page.size < PlexApi.PAGE) break
                start += PlexApi.PAGE
            }
        }
        return out
    }

    /** Fichiers d'un film (fiche), ou d'un épisode « saison:épisode » d'une série. */
    suspend fun plexFiles(server: MediaServer, title: IndexedTitle, episode: String?): List<MediaFile> {
        val h = PlexApi.headers(deviceId(), server.token)
        if (episode == null) return PlexApi.metadataOf(obj(server.url + "/library/metadata/" + title.key, h)).flatMap(PlexApi::filesOf)
        return PlexApi.episodesOf(obj(server.url + "/library/metadata/" + title.key + "/allLeaves", h, timeoutMs = SCAN_MS))[episode].orEmpty()
    }

    // ---------- Jellyfin / Emby ----------

    suspend fun jellyfinLogin(kind: MediaServerKind, url: String, username: String, password: String): JellyfinLogin {
        val base = JellyfinApi.apiBase(kind, url)
        runCatching { api.thirdParty("$base/System/Info/Public", timeoutMs = PROBE_MS) }.onFailure {
            if (it is CancellationException) throw it
            throw ApiException("server_unreachable", cause = it)
        }
        val res = runCatching { obj("$base/Users/AuthenticateByName", JellyfinApi.authHeaders(kind, deviceId()), HttpMethod.Post, JellyfinApi.loginBody(username, password)) }
            .getOrElse { if (it is ApiException && (it.status == 401 || it.status == 403)) throw ApiException("denied", it.status) else throw it }
        return JellyfinApi.loginOf(res) ?: throw ApiException("no_session")
    }

    suspend fun jellyfinScan(server: MediaServer): List<IndexedTitle> {
        val h = JellyfinApi.authHeaders(server.kind, deviceId(), server.token)
        val out = mutableListOf<IndexedTitle>()
        var start = 0
        while (out.size < MAX_TITLES) {
            val data = obj(JellyfinApi.itemsPageUrl(server.kind, server.url, server.userId.orEmpty(), start), h, timeoutMs = SCAN_MS)
            val items = (data["Items"] as? kotlinx.serialization.json.JsonArray).orEmpty().filterIsInstance<JsonObject>()
            out += items.mapNotNull(JellyfinApi::titleOf)
            val total = data.long("TotalRecordCount")
            if (items.size < JellyfinApi.PAGE || (total != null && start + JellyfinApi.PAGE >= total)) break
            start += JellyfinApi.PAGE
        }
        return out
    }

    suspend fun jellyfinFiles(server: MediaServer, title: IndexedTitle, episode: String?): List<MediaFile> {
        val base = JellyfinApi.apiBase(server.kind, server.url)
        val h = JellyfinApi.authHeaders(server.kind, deviceId(), server.token)
        val user = server.userId.orEmpty()
        if (title.type == MediaType.Movie || episode == null) {
            return JellyfinApi.filesOf(obj("$base/Users/$user/Items/${title.key}?Fields=MediaSources,Path", h))
        }
        return JellyfinApi.episodesOf(obj("$base/Shows/${title.key}/Episodes?UserId=$user&Fields=MediaSources,Path", h, timeoutMs = SCAN_MS))[episode].orEmpty()
    }

    // ---------- Débrideurs ----------

    /** Vérifie une clé auprès du débrideur (depuis l'appareil) ; lève si elle est refusée. */
    suspend fun checkDebrid(service: String, key: String) {
        val (url, headers) = when (service) {
            "realdebrid" -> "https://api.real-debrid.com/rest/1.0/user" to mapOf("Authorization" to "Bearer $key")
            "alldebrid" -> "https://api.alldebrid.com/v4/user?agent=laststream" to mapOf("Authorization" to "Bearer $key")
            "torbox" -> "https://api.torbox.app/v1/api/user/me" to mapOf("Authorization" to "Bearer $key")
            "premiumize" -> "https://www.premiumize.me/api/account/info?apikey=$key" to emptyMap()
            else -> throw ApiException("unsupported")
        }
        val res = api.thirdParty(url, headers = headers, timeoutMs = PROBE_MS)
        if (service == "premiumize" && (res as? JsonObject)?.get("status")?.toString()?.contains("error") == true) {
            throw ApiException("denied", 401)
        }
    }

    companion object {
        const val TIMEOUT_MS = 20_000L
        const val SCAN_MS = 60_000L
        const val PROBE_MS = 6_000L
        const val MAX_TITLES = 50_000
    }
}
