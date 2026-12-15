package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlexPin
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** Serveur Plex du compte : adresses dans l'ordre d'essai (https direct, puis distant, puis relais). */
data class PlexServerInfo(val name: String, val token: String, val uris: List<String>, val owned: Boolean)

/**
 * Plex comme source (mediaServers/plex.ts, data/migration/plex.ts) : code PIN plex.tv, serveurs du compte, bibliothèques
 * Films et Séries avec leurs identifiants, épisodes, adresse de lecture directe. Fonctions pures : le transport est
 * dans core.data, depuis l'appareil (le jeton n'est jamais envoyé à Laststream).
 */
object PlexApi {
    const val PLEX_TV = "https://plex.tv/api/v2/"
    const val PRODUCT = "Laststream"
    const val PAGE = 500

    fun headers(clientId: String, token: String? = null): Map<String, String> = buildMap {
        put("Accept", "application/json")
        put("X-Plex-Product", PRODUCT)
        put("X-Plex-Client-Identifier", clientId)
        if (!token.isNullOrBlank()) put("X-Plex-Token", token)
    }

    /** Réponse de `POST pins?strong=true` → code PIN et page d'autorisation, null si incomplète. */
    fun pinOf(raw: JsonObject, clientId: String): PlexPin? {
        val id = raw.long("id")?.takeIf { it > 0 } ?: return null
        val code = raw.str("code") ?: return null
        val q = "clientID=${AddonManifests.enc(clientId)}&code=${AddonManifests.enc(code)}&" +
            "${AddonManifests.enc("context[device][product]")}=$PRODUCT"
        return PlexPin(id, code, "https://app.plex.tv/auth#?$q")
    }

    /** Jeton d'une réponse `GET pins/{id}`, null tant que l'utilisateur n'a pas autorisé. */
    fun tokenOf(raw: JsonObject): String? = raw.str("authToken")

    /** Serveurs du compte (`GET resources`) qui ont au moins une adresse. */
    fun serversOf(raw: JsonElement, fallbackToken: String): List<PlexServerInfo> = (raw as? JsonArray).orEmpty()
        .filterIsInstance<JsonObject>()
        .filter { it.str("provides").orEmpty().split(',').contains("server") }
        .map { o ->
            val uris = o.objects("connections").sortedBy(::connectionRank).mapNotNull { it.str("uri")?.trimEnd('/') }
            PlexServerInfo(o.str("name") ?: "Plex", o.str("accessToken") ?: fallbackToken, uris, o.bool("owned") == true)
        }
        .filter { it.uris.isNotEmpty() }

    private fun connectionRank(c: JsonObject): Int =
        (if (c.bool("relay") == true) 3 else 0) + (if (c.str("protocol") == "https") 0 else 2) + (if (c.bool("local") == true) 0 else 1)

    private fun container(raw: JsonObject): JsonObject = raw.obj("MediaContainer") ?: JsonObject(emptyMap())

    /** Bibliothèques Films et Séries d'un serveur (`/library/sections`) : clé et type. */
    fun sectionsOf(raw: JsonObject): List<Pair<String, MediaType>> = container(raw).objects("Directory").mapNotNull { d ->
        val key = d.str("key") ?: return@mapNotNull null
        when (d.str("type")) {
            "movie" -> key to MediaType.Movie
            "show" -> key to MediaType.Series
            else -> null
        }
    }

    /** Fiches d'une page de bibliothèque. */
    fun metadataOf(raw: JsonObject): List<JsonObject> = container(raw).objects("Metadata")

    /** Identifiants d'une fiche (`Guid: [{id: 'imdb://tt…'}]`, ou ancien `guid` d'agent) : TMDB et IMDb. */
    fun idsOf(meta: JsonObject): Pair<String?, String?> {
        val ids = meta.objects("Guid").mapNotNull { it.str("id") } + listOfNotNull(meta.str("guid"))
        val tmdb = ids.firstNotNullOfOrNull { Regex("^(?:tmdb|com\\.plexapp\\.agents\\.themoviedb)://(\\d+)").find(it)?.groupValues?.get(1) }
        val imdb = ids.firstNotNullOfOrNull { Regex("imdb://(tt\\d+)").find(it)?.groupValues?.get(1) }
        return tmdb to imdb
    }

    /** Fiche Plex → titre de l'inventaire ; null sans clé ou sans identifiant exploitable. */
    fun titleOf(meta: JsonObject, type: MediaType): IndexedTitle? {
        val key = meta.str("ratingKey") ?: return null
        val (tmdb, imdb) = idsOf(meta)
        if (tmdb == null && imdb == null) return null
        return IndexedTitle(type, key, meta.str("title").orEmpty(), tmdb, imdb)
    }

    private val RES_HEIGHT = mapOf("4k" to 2160, "2160" to 2160, "1080" to 1080, "720" to 720, "576" to 576, "480" to 480, "sd" to 480)

    /** Fichiers d'une fiche (`Media[].Part[]`). */
    fun filesOf(meta: JsonObject): List<MediaFile> = meta.objects("Media").flatMap { media ->
        val height = media.long("height")?.toInt() ?: RES_HEIGHT[media.str("videoResolution")?.lowercase()]
        media.objects("Part").mapNotNull { part ->
            val key = part.str("key")?.takeIf { it.startsWith("/library/parts/") } ?: return@mapNotNull null
            MediaFile(
                ref = key,
                name = part.str("file")?.split('/', '\\')?.lastOrNull()?.ifBlank { null } ?: meta.str("title").orEmpty(),
                sizeBytes = part.long("size"),
                height = height,
                codec = media.str("videoCodec"),
                container = (part.str("container") ?: media.str("container"))?.lowercase(),
            )
        }
    }

    /** Épisodes d'une série (`/allLeaves`) par « saison:épisode ». */
    fun episodesOf(raw: JsonObject): Map<String, List<MediaFile>> = metadataOf(raw).mapNotNull { ep ->
        val s = ep.long("parentIndex")?.toInt() ?: return@mapNotNull null
        val e = ep.long("index")?.toInt() ?: return@mapNotNull null
        MediaLibrary.episodeKey(s, e) to filesOf(ep)
    }.filter { it.second.isNotEmpty() }.groupBy({ it.first }, { it.second }).mapValues { (_, v) -> v.flatten() }

    /** Lecture directe d'une partie (fichier d'origine, sans transcodage). */
    fun streamUrl(base: String, token: String, file: MediaFile): String =
        base + file.ref + (if ('?' in file.ref) "&" else "?") + "download=0&X-Plex-Token=" + AddonManifests.enc(token)

    fun sectionPageUrl(base: String, key: String, start: Int): String =
        "$base/library/sections/${AddonManifests.enc(key)}/all?includeGuids=1&X-Plex-Container-Start=$start&X-Plex-Container-Size=$PAGE"
}
