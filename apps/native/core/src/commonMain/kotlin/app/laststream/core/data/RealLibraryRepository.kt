package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.ContinueDto
import app.laststream.core.api.ContinueItemDto
import app.laststream.core.api.LibraryDto
import app.laststream.core.api.LibraryItemDto
import app.laststream.core.api.LibraryWriteDto
import app.laststream.core.api.ProgressWriteDto
import app.laststream.core.api.TitleProgressDto
import app.laststream.core.api.TitleProgressItemDto
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.tmdb.TmdbImages
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * « Ma liste », « Reprendre la lecture » et progression du profil actif (routes `/user/profiles/:id/…`), comme
 * ServerUserStore du web : la progression est écrite sur le compte à chaque sauvegarde, donc reprise sur les autres appareils ;
 * une écriture refusée (réseau coupé) est gardée et renvoyée à la prochaine sauvegarde ou relecture.
 */
class RealLibraryRepository(
    private val api: ApiClient,
    private val profileState: ProfileState,
    private val tmdb: TmdbClient,
) : LibraryRepository {

    private val list = MutableStateFlow<List<TitleSummary>>(emptyList())
    private val cont = MutableStateFlow<List<TitleSummary>>(emptyList())
    override val myList: StateFlow<List<TitleSummary>> = list
    override val continueWatching: StateFlow<List<TitleSummary>> = cont

    /** Dernière écriture de progression non envoyée, par titre (`type:id`). */
    private val unsynced = LinkedHashMap<String, Pair<String, ProgressWriteDto>>()

    private fun profileId(): String = profileState.profile?.id ?: throw ApiException(ApiException.NO_PROFILE)
    private fun base(id: String) = "/profiles/${id.encodeURLPathPart()}"

    override suspend fun refresh() {
        val pid = profileState.profile?.id
        if (pid == null) {
            list.value = emptyList(); cont.value = emptyList(); return
        }
        flushUnsynced()
        coroutineScope {
            val lib = async { api.user(base(pid) + "/library", LibraryDto.serializer(), profileId = pid).items }
            val resume = async { api.user(base(pid) + "/continue", ContinueDto.serializer(), profileId = pid).items }
            list.value = lib.await().mapNotNull(::libraryItem)
            cont.value = continueItems(resume.await())
        }
    }

    override suspend fun setInMyList(title: TitleSummary, inList: Boolean) {
        val pid = profileId()
        val before = list.value
        list.value = if (inList) listOf(title) + before.filter { it.key != title.key } else before.filter { it.key != title.key }
        val path = "${base(pid)}/library/${kind(title.type)}/${title.id.encodeURLPathPart()}"
        try {
            if (inList) {
                val body = LibraryWriteDto(title.title.ifBlank { title.id }.take(200), title.posterUrl?.let { TmdbImages.resize(it, "w500") }, title.imdbId)
                api.userUnit(path, HttpMethod.Put, api.encode(LibraryWriteDto.serializer(), body), profileId = pid)
            } else {
                api.userUnit(path, HttpMethod.Delete, profileId = pid)
            }
        } catch (e: Exception) {
            list.value = before
            throw e
        }
    }

    override suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double) {
        if (durationSec <= 0 || positionSec < 0) return
        val pid = profileState.profile?.id ?: return
        val t = request.title
        val tmdbId = t.id.toLongOrNull() ?: return
        val body = ProgressWriteDto(
            type = kind(t.type),
            tmdbId = tmdbId,
            season = request.season,
            episode = request.episode,
            positionSec = positionSec.toLong(),
            durationSec = durationSec.toLong(),
        )
        updateContinueLocally(t, request, positionSec, durationSec)
        unsynced.remove(t.key)
        try {
            api.userUnit(base(pid) + "/progress", HttpMethod.Put, api.encode(ProgressWriteDto.serializer(), body), profileId = pid)
        } catch (e: ApiException) {
            // Refusée ou réseau coupé : renvoyée plus tard si c'est encore la dernière écriture du titre.
            unsynced[t.key] = pid to body
        }
    }

    override suspend fun removeFromContinue(title: TitleSummary) {
        val pid = profileId()
        cont.value = cont.value.filter { it.key != title.key }
        api.userUnit("${base(pid)}/continue/${kind(title.type)}/${title.id.encodeURLPathPart()}", HttpMethod.Delete, profileId = pid)
    }

    override suspend fun resumePosition(type: MediaType, id: String, season: Int?, episode: Int?): Double? {
        val pid = profileState.profile?.id ?: return null
        val items = titleProgress(pid, type, id)
        val item = items.firstOrNull { type == MediaType.Movie || (it.season == season && it.episode == episode) } ?: return null
        return resumeOf(item)
    }

    /** Progression de tous les épisodes d'un titre (fiche série : barres et « vu »). */
    suspend fun titleProgress(type: MediaType, id: String): List<TitleProgressItemDto> {
        val pid = profileState.profile?.id ?: return emptyList()
        return titleProgress(pid, type, id)
    }

    private suspend fun titleProgress(pid: String, type: MediaType, id: String): List<TitleProgressItemDto> =
        api.user("${base(pid)}/progress/${kind(type)}/${id.encodeURLPathPart()}", TitleProgressDto.serializer(), profileId = pid).items

    fun isInList(type: MediaType, id: String): Boolean = list.value.any { it.type == type && it.id == id }

    // ---------- interne ----------

    private suspend fun flushUnsynced() {
        for ((key, pending) in unsynced.toList()) {
            val ok = runCatching { api.userUnit(base(pending.first) + "/progress", HttpMethod.Put, api.encode(ProgressWriteDto.serializer(), pending.second), profileId = pending.first) }.isSuccess
            if (ok) unsynced.remove(key) else return
        }
    }

    private fun libraryItem(dto: LibraryItemDto): TitleSummary? {
        // Sans identifiant TMDB (import Stremio sans jeton), le titre ne peut pas s'ouvrir.
        val id = dto.tmdbId ?: return null
        return TitleSummary(
            id = id.toString(),
            type = typeOf(dto.type),
            title = dto.title,
            posterUrl = dto.poster?.let { TmdbImages.resize(it, "w500") },
            imdbId = dto.imdbId,
        )
    }

    /** Titres de « Reprendre » : fiche TMDB de chaque élément (en cache), progression et épisode à reprendre. */
    private suspend fun continueItems(items: List<ContinueItemDto>): List<TitleSummary> = coroutineScope {
        items.filter { it.tmdbId != null }.take(MAX_CONTINUE).map { item ->
            async {
                val type = typeOf(item.type)
                val summary = runCatching { tmdb.summary(type, item.tmdbId.toString()) }.getOrNull()
                    ?: TitleSummary(item.tmdbId.toString(), type, "")
                val duration = item.durationSec ?: 0.0
                summary.copy(
                    progress = if (duration > 0) (item.positionSec / duration).toFloat().coerceIn(0f, 1f) else null,
                    resumeSeason = item.season?.takeIf { type == MediaType.Series },
                    resumeEpisode = item.episode?.takeIf { type == MediaType.Series },
                    resumePositionSec = item.positionSec,
                    imdbId = summary.imdbId ?: item.imdbId,
                )
            }
        }.awaitAll()
    }

    private fun updateContinueLocally(t: TitleSummary, request: PlayRequest, positionSec: Double, durationSec: Double) {
        val ratio = positionSec / durationSec
        val rest = cont.value.filter { it.key != t.key }
        // En cours entre 2 % et 95 % ; un film fini ou à peine commencé n'y est pas (le serveur propose l'épisode suivant).
        cont.value = if (ratio in 0.02..0.95) {
            listOf(t.copy(progress = ratio.toFloat(), resumeSeason = request.season, resumeEpisode = request.episode, resumePositionSec = positionSec)) + rest
        } else rest
    }

    companion object {
        const val MAX_CONTINUE = 20

        fun kind(type: MediaType): String = if (type == MediaType.Series) "series" else "movie"
        fun typeOf(kind: String): MediaType = if (kind == "series" || kind == "tv") MediaType.Series else MediaType.Movie

        /** Position de reprise : null si fini, à peine commencé (< 2 %) ou au-delà de 95 %. */
        fun resumeOf(item: TitleProgressItemDto): Double? {
            if (item.finished || item.durationSec <= 0) return null
            val ratio = item.positionSec / item.durationSec
            return if (ratio in 0.02..0.95) item.positionSec else null
        }
    }
}

/** Clé unique d'un titre (`movie:603`). */
val TitleSummary.key: String get() = "${type.name}:$id"
