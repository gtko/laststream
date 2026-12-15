package app.laststream.core.sources

import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.StreamSource
import kotlinx.serialization.Serializable

/** Fichier vidéo d'un serveur (mediaServers/types.ts `MediaFile`). [ref] : clé de partie Plex ou Id Jellyfin. */
data class MediaFile(
    val ref: String,
    val name: String,
    val sourceId: String? = null,
    val sizeBytes: Long? = null,
    val height: Int? = null,
    val codec: String? = null,
    val container: String? = null,
    val languages: List<String> = emptyList(),
)

/** Titre de l'inventaire d'un serveur : ses identifiants et sa clé sur le serveur (ratingKey Plex, Id Jellyfin). */
@Serializable
data class IndexedTitle(val type: MediaType, val key: String, val title: String = "", val tmdb: String? = null, val imdb: String? = null)

/**
 * Médiathèque (mediaServers/owned.ts, streams.ts) : inventaire des titres possédés, conversion des fichiers en sources
 * de lecture et place de ces sources par rapport à celles des extensions (ordre de la liste unique). Fonctions pures.
 */
object MediaLibrary {
    /** Score des fichiers rangés avant les extensions : toujours devant (l'ordre de la liste fait foi, pas la qualité). */
    const val BEFORE_ADDONS = 1_000_000.0
    /** Score des fichiers rangés sous une extension : après tous les flux des extensions. */
    const val AFTER_ADDONS = -1_000_000.0

    fun ownedKeys(type: MediaType, tmdb: String?, imdb: String?): List<String> = PlaybackPolicy.ownedKeys(type, tmdb, imdb)

    /** Ensemble des clés possédées d'un inventaire. */
    fun ownedSet(titles: List<IndexedTitle>): Set<String> = titles.flatMap { ownedKeys(it.type, it.tmdb, it.imdb) }.toSet()

    /** Fiche d'un inventaire pour un titre (par TMDB, puis IMDb), null si le serveur ne l'a pas. */
    fun find(titles: List<IndexedTitle>, type: MediaType, tmdb: String?, imdb: String?): IndexedTitle? {
        val wanted = ownedKeys(type, tmdb, imdb)
        return wanted.firstNotNullOfOrNull { k -> titles.firstOrNull { k in ownedKeys(it.type, it.tmdb, it.imdb) } }
    }

    /** Qualité lisible d'une hauteur d'image (2160 → « 2160p »). */
    fun quality(height: Int?): String? = when {
        height == null || height <= 0 -> null
        height >= 2000 -> "2160p"
        height >= 1300 -> "1440p"
        height >= 1000 -> "1080p"
        height >= 700 -> "720p"
        else -> "480p"
    }

    /**
     * Source de lecture d'un fichier du serveur [server], à la place [rank] de la médiathèque : devant les extensions,
     * ou derrière si le serveur est rangé sous une extension.
     */
    fun toStream(server: MediaServer, file: MediaFile, url: String, rank: Int): StreamSource = StreamSource(
        id = "media#${server.id}#${file.sourceId ?: file.ref}",
        label = listOf(server.name, file.name).filter { it.isNotBlank() }.joinToString("\n"),
        url = url,
        origin = server.name,
        quality = quality(file.height),
        sizeBytes = file.sizeBytes,
        language = file.languages.joinToString(",").ifEmpty { null },
        filename = file.name,
        score = (if (server.afterAddons) AFTER_ADDONS else BEFORE_ADDONS) - rank,
    )

    /** Fichiers d'un épisode dans un index « saison:épisode ». */
    fun episodeKey(season: Int, episode: Int): String = "$season:$episode"
}
