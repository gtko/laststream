package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Session ouverte sur un serveur Jellyfin ou Emby : seul le jeton est gardé, jamais le mot de passe. */
data class JellyfinLogin(val token: String, val userId: String)

/**
 * Jellyfin et Emby comme sources (mediaServers/jellyfin.ts, même API héritée d'Emby) : identifiants, films et séries avec
 * leurs identifiants, épisodes, lecture du fichier d'origine. Fonctions pures.
 */
object JellyfinApi {
    const val PAGE = 500
    private const val VERSION = "1.0"

    /** Racine de l'API : Emby la sert sous `/emby`, Jellyfin à la racine. */
    fun apiBase(kind: MediaServerKind, url: String): String {
        val base = url.trim().trimEnd('/')
        return if (kind == MediaServerKind.Emby) base.replace(Regex("/emby$", RegexOption.IGNORE_CASE), "") + "/emby" else base
    }

    /** `Authorization` pour Jellyfin (10.11 refuse l'ancien en-tête), `X-Emby-Authorization` pour Emby. */
    fun authHeaders(kind: MediaServerKind, deviceId: String, token: String = ""): Map<String, String> {
        val value = "MediaBrowser Client=\"Laststream\", Device=\"Laststream\", DeviceId=\"$deviceId\", Version=\"$VERSION\"" +
            if (token.isNotEmpty()) ", Token=\"$token\"" else ""
        return if (kind == MediaServerKind.Emby) {
            buildMap { put("X-Emby-Authorization", value); if (token.isNotEmpty()) put("X-Emby-Token", token) }
        } else mapOf("Authorization" to value)
    }

    /** Corps de `POST /Users/AuthenticateByName`. */
    fun loginBody(username: String, password: String): JsonObject =
        JsonObject(mapOf("Username" to JsonPrimitive(username), "Pw" to JsonPrimitive(password)))

    /** Réponse d'authentification → jeton et utilisateur, null si le serveur n'a pas ouvert de session. */
    fun loginOf(raw: JsonObject): JellyfinLogin? {
        val token = raw.str("AccessToken") ?: return null
        val user = raw.obj("User")?.str("Id") ?: return null
        return JellyfinLogin(token, user)
    }

    /** Élément `Movie` ou `Series` → titre de l'inventaire ; null sans identifiant TMDB ni IMDb. */
    fun titleOf(item: JsonObject): IndexedTitle? {
        val type = when (item.str("Type")) {
            "Movie" -> MediaType.Movie
            "Series" -> MediaType.Series
            else -> return null
        }
        val key = item.str("Id") ?: return null
        val ids = item.obj("ProviderIds")?.mapKeys { it.key.lowercase() }.orEmpty()
        val tmdb = (ids["tmdb"] as? JsonPrimitive)?.content?.takeIf { Regex("^\\d+$").matches(it) && it != "0" }
        val imdb = (ids["imdb"] as? JsonPrimitive)?.content?.let { Regex("(tt\\d{5,10})").find(it)?.value }
        if (tmdb == null && imdb == null) return null
        return IndexedTitle(type, key, item.str("Name").orEmpty(), tmdb, imdb)
    }

    /** Fichiers d'un élément (`MediaSources[]`, protocole `File` seulement). */
    fun filesOf(item: JsonObject): List<MediaFile> {
        val id = item.str("Id") ?: return emptyList()
        return item.objects("MediaSources").filter { (it.str("Protocol") ?: "File") == "File" }.map { src ->
            val streams = src.objects("MediaStreams")
            val video = streams.firstOrNull { it.str("Type") == "Video" }
            val audios = streams.filter { it.str("Type") == "Audio" }
            MediaFile(
                ref = id,
                sourceId = src.str("Id") ?: id,
                name = src.str("Path")?.split('/', '\\')?.lastOrNull()?.ifBlank { null } ?: src.str("Name") ?: item.str("Name").orEmpty(),
                sizeBytes = src.long("Size"),
                height = video?.long("Height")?.toInt(),
                codec = video?.str("Codec"),
                container = src.str("Container")?.substringBefore(',')?.lowercase(),
                languages = audios.sortedByDescending { it.bool("IsDefault") == true }.mapNotNull { lang2(it.str("Language")) }.distinct(),
            )
        }
    }

    /** Épisodes d'une série (`/Shows/{id}/Episodes`) par « saison:épisode » ; un fichier double est rangé sous les deux. */
    fun episodesOf(raw: JsonObject): Map<String, List<MediaFile>> {
        val out = linkedMapOf<String, MutableList<MediaFile>>()
        for (ep in raw.objects("Items")) {
            val s = ep.long("ParentIndexNumber")?.toInt() ?: continue
            val e = ep.long("IndexNumber")?.toInt() ?: continue
            val files = filesOf(ep)
            if (files.isEmpty()) continue
            val end = ep.long("IndexNumberEnd")?.toInt()?.takeIf { it > e } ?: e
            for (n in e..end) out.getOrPut(MediaLibrary.episodeKey(s, n)) { mutableListOf() } += files
        }
        return out
    }

    /** Lecture du fichier d'origine (`static=true` : ni transcodage ni remux). */
    fun streamUrl(kind: MediaServerKind, url: String, token: String, file: MediaFile): String {
        val q = "static=true&MediaSourceId=${AddonManifests.enc(file.sourceId ?: file.ref)}&api_key=${AddonManifests.enc(token)}"
        return apiBase(kind, url) + "/Videos/" + AddonManifests.enc(file.ref) + "/stream" + (file.container?.let { ".$it" } ?: "") + "?" + q
    }

    fun itemsPageUrl(kind: MediaServerKind, url: String, userId: String, start: Int): String =
        apiBase(kind, url) + "/Users/" + AddonManifests.enc(userId) + "/Items?Recursive=true&IncludeItemTypes=Movie,Series" +
            "&Fields=ProviderIds,ProductionYear&StartIndex=$start&Limit=$PAGE&EnableImages=false&EnableUserData=false"

    private val LANGS = mapOf(
        "fre" to "fr", "fra" to "fr", "french" to "fr", "eng" to "en", "english" to "en", "spa" to "es", "ger" to "de", "deu" to "de",
        "ita" to "it", "jpn" to "ja", "kor" to "ko", "por" to "pt", "dut" to "nl", "nld" to "nl", "rus" to "ru",
    )

    /** Code ISO 639-2 ou 639-1 → code à deux lettres, sinon null. */
    fun lang2(code: String?): String? {
        val c = code?.trim()?.lowercase()?.ifEmpty { null } ?: return null
        return LANGS[c] ?: c.takeIf { Regex("^[a-z]{2}$").matches(it) }
    }
}
