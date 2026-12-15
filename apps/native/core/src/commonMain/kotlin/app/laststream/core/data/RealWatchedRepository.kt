package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.LibraryDto
import app.laststream.core.api.LibraryItemDto
import app.laststream.core.api.LibraryWriteDto
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedEntry
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.tmdb.TmdbImages
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLParameter
import io.ktor.http.encodeURLPathPart
import kotlinx.serialization.Serializable

/**
 * Marques « vu », « À voir plus tard », « Ma liste » et titres masqués du profil actif (routes `/user/profiles/:id/…` :
 * services/core/src/user/routes.ts et social-routes.ts). Sans `api`, graphe non branché : listes vides, écritures sans effet
 * (comportement du stub). Sans profil actif : lectures vides, écritures refusées (`NO_PROFILE`).
 */
class RealWatchedRepository(
    private val api: ApiClient? = null,
    private val profileId: () -> String? = { null },
) : WatchedRepository {

    override suspend fun watched(): List<WatchedEntry> = readAs(emptyList<WatchedEntry>()) { client, pid ->
        client.user("${base(pid)}/watched", WatchedListWire.serializer(), profileId = pid).items.mapNotNull { row ->
            row.tmdbId?.let { WatchedEntry(RealLibraryRepository.typeOf(row.type), it.toString(), row.lastWatchedAt) }
        }
    }

    override suspend fun isWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?): Boolean =
        readAs(false) { client, pid ->
            val path = "${base(pid)}/watched/${RealLibraryRepository.kind(type)}/${tmdbId.encodeURLPathPart()}"
            val state = client.user(path, WatchedStateWire.serializer(), profileId = pid)
            when {
                type == MediaType.Movie -> state.movie == true
                episode == null -> state.episodes.any { it.finished }
                else -> state.episodes.any { it.season == episode.season && it.episode == episode.episode && it.finished }
            }
        }

    override suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?, watched: Boolean) {
        if (type == MediaType.Series) {
            // Le serveur refuse une série sans épisodes : jamais d'écriture au niveau du titre.
            requireNotNull(episode) { "episode_requis_pour_une_serie" }
            setEpisodesWatched(type, tmdbId, listOf(episode), watched)
        } else {
            write(type, tmdbId, null, watched)
        }
    }

    override suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean) {
        require(type == MediaType.Series) { "serie_requise" }
        // Un seul PUT par tranche : le serveur accepte de 1 à 2000 épisodes par écriture.
        episodes.chunked(MAX_EPISODES_PER_WRITE).forEach { write(type, tmdbId, it.map { ref -> EpisodeWire(ref.season, ref.episode) }, watched) }
    }

    private suspend fun write(type: MediaType, tmdbId: String, episodes: List<EpisodeWire>?, watched: Boolean) = writeAs { client, pid ->
        val body = WatchedWriteWire(RealLibraryRepository.kind(type), tmdbId.toLong(), episodes, watched)
        client.userUnit("${base(pid)}/watched", HttpMethod.Put, client.encode(WatchedWriteWire.serializer(), body), profileId = pid)
    }

    override suspend fun watchLater(): List<TitleSummary> = titlesIn("watchlater")

    override suspend fun setWatchLater(title: TitleSummary, inList: Boolean) = setListed("watchlater", title, inList)

    override suspend fun library(): List<TitleSummary> = titlesIn("library")

    override suspend fun setInLibrary(title: TitleSummary, inList: Boolean) = setListed("library", title, inList)

    override suspend fun hidden(): List<TitleSummary> = readAs(emptyList<TitleSummary>()) { client, pid ->
        val out = mutableListOf<TitleSummary>()
        var cursor: String? = null
        var pages = 0
        do {
            val page = client.user(hiddenPath(pid, cursor), HiddenPageWire.serializer(), profileId = pid)
            out += page.items.mapNotNull { hiddenTitle(it) }
            cursor = page.nextCursor
            pages++
        } while (cursor != null && pages < MAX_HIDDEN_PAGES)
        out
    }

    override suspend fun setHidden(title: TitleSummary, hidden: Boolean) = writeAs { client, pid ->
        if (hidden) {
            val poster = title.posterUrl?.let { TmdbImages.resize(it, "w500") }.orEmpty().takeIf { it.length <= MAX_POSTER } ?: ""
            val body = HiddenWriteWire(listOf(HiddenEntryWire(hiddenKey(title), title.title.take(MAX_TITLE), poster)))
            client.userUnit("${base(pid)}/hidden", HttpMethod.Put, client.encode(HiddenWriteWire.serializer(), body), profileId = pid)
        } else {
            val body = HiddenRemoveWire(listOf(hiddenKey(title)))
            client.userUnit("${base(pid)}/hidden/remove", HttpMethod.Post, client.encode(HiddenRemoveWire.serializer(), body), profileId = pid)
        }
    }

    // ---------- interne ----------

    private suspend fun titlesIn(collection: String): List<TitleSummary> = readAs(emptyList<TitleSummary>()) { client, pid ->
        client.user("${base(pid)}/$collection", LibraryDto.serializer(), profileId = pid).items.mapNotNull { titleOf(it) }
    }

    private suspend fun setListed(collection: String, title: TitleSummary, inList: Boolean) = writeAs { client, pid ->
        val path = "${base(pid)}/$collection/${RealLibraryRepository.kind(title.type)}/${title.id.encodeURLPathPart()}"
        if (inList) {
            val poster = title.posterUrl?.let { TmdbImages.resize(it, "w500") }
            val body = LibraryWriteDto(title.title.ifBlank { title.id }.take(MAX_TITLE), poster, title.imdbId)
            client.userUnit(path, HttpMethod.Put, client.encode(LibraryWriteDto.serializer(), body), profileId = pid)
        } else {
            client.userUnit(path, HttpMethod.Delete, profileId = pid)
        }
    }

    private fun titleOf(dto: LibraryItemDto): TitleSummary? {
        val id = dto.tmdbId ?: return null
        return TitleSummary(
            id = id.toString(),
            type = RealLibraryRepository.typeOf(dto.type),
            title = dto.title,
            posterUrl = dto.poster?.let { TmdbImages.resize(it, "w500") },
            imdbId = dto.imdbId,
        )
    }

    private fun hiddenPath(pid: String, cursor: String?): String {
        val after = cursor?.let { "&cursor=${it.encodeURLParameter()}" }.orEmpty()
        return "${base(pid)}/hidden?limit=$HIDDEN_PAGE$after"
    }

    /** Clé serveur d'un titre masqué : `movie:603` ou `tv:1399`. */
    private fun hiddenKey(title: TitleSummary): String =
        (if (title.type == MediaType.Series) "tv" else "movie") + ":" + title.id

    private fun hiddenTitle(item: HiddenItemWire): TitleSummary? {
        val (kind, id) = HIDDEN_KEY.matchEntire(item.key)?.destructured ?: return null
        val type = if (kind == "tv") MediaType.Series else MediaType.Movie
        return TitleSummary(id, type, item.title, posterUrl = item.poster.takeIf { it.isNotBlank() })
    }

    private fun base(pid: String): String = "/profiles/${pid.encodeURLPathPart()}"

    private suspend fun <T> readAs(empty: T, block: suspend (ApiClient, String) -> T): T {
        val client = api ?: return empty
        val pid = profileId() ?: return empty
        return block(client, pid)
    }

    private suspend fun writeAs(block: suspend (ApiClient, String) -> Unit) {
        val client = api ?: return
        val pid = profileId() ?: throw ApiException(ApiException.NO_PROFILE)
        block(client, pid)
    }

    private companion object {
        val HIDDEN_KEY = Regex("^(movie|tv):(\\d+)$")
        const val HIDDEN_PAGE = 500
        const val MAX_HIDDEN_PAGES = 40
        const val MAX_TITLE = 200
        const val MAX_EPISODES_PER_WRITE = 2000
        const val MAX_POSTER = 200
    }
}

// Formats JSON des routes /user (lus et écrits tels que le serveur les définit).

@Serializable
private data class WatchedListWire(val items: List<WatchedRowWire> = emptyList())

@Serializable
private data class WatchedRowWire(val type: String, val tmdbId: Long? = null, val lastWatchedAt: String? = null)

@Serializable
private data class WatchedStateWire(val movie: Boolean? = null, val episodes: List<WatchedEpisodeWire> = emptyList())

@Serializable
private data class WatchedEpisodeWire(val season: Int, val episode: Int, val finished: Boolean = false)

@Serializable
private data class EpisodeWire(val season: Int, val episode: Int)

@Serializable
private data class WatchedWriteWire(val type: String, val tmdbId: Long, val episodes: List<EpisodeWire>? = null, val watched: Boolean)

@Serializable
private data class HiddenPageWire(val items: List<HiddenItemWire> = emptyList(), val nextCursor: String? = null)

@Serializable
private data class HiddenItemWire(val key: String, val title: String = "", val poster: String = "")

@Serializable
private data class HiddenEntryWire(val key: String, val title: String, val poster: String)

@Serializable
private data class HiddenWriteWire(val entries: List<HiddenEntryWire>)

@Serializable
private data class HiddenRemoveWire(val keys: List<String>)

