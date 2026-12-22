package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.asObject
import app.laststream.core.api.bool
import app.laststream.core.api.int
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.BitfieldVideo
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationReaders
import app.laststream.core.model.MigrationRef
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.StremioException
import app.laststream.core.model.StremioFailure
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.MigrationRepository
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.tmdb.TmdbMapper
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** Import réel : compte Stremio lu depuis l'appareil, titres résolus sur TMDB, écritures sur le profil actif. */
class RealMigrationRepository(
    private val api: ApiClient,
    private val profileState: ProfileState,
    private val tmdb: TmdbClient,
    private val library: LibraryRepository,
    watched: WatchedRepository,
) : MigrationRepository {
    private val writer = MigrationWriter(library, watched, ::resolve, ::cinemetaVideos, ::saveProgress)

    override suspend fun readStremio(email: String, password: String): MigrationBundle {
        val login = stremio("login") { put("type", "Login"); put("email", email.trim()); put("password", password); put("facebook", false) }
        val key = login.asObject?.str("authKey") ?: throw StremioException(StremioFailure.Other)
        try {
            val items = stremio("datastoreGet") { put("authKey", key); put("collection", "libraryItem"); putJsonArray("ids") {}; put("all", true) }
            return MigrationReaders.parse(MigrationSource.Stremio, items.toString())
        } finally {
            // Session de lecture seulement : fermée même si la lecture échoue ou si l'écran est quitté.
            withContext(NonCancellable) { runCatching { stremio("logout") { put("type", "Logout"); put("authKey", key) } } }
        }
    }

    private suspend fun stremio(method: String, body: JsonObjectBuilder.() -> Unit): JsonElement {
        val res = try {
            api.thirdParty(STREMIO_API + method, HttpMethod.Post, body = buildJsonObject(body), timeoutMs = STREMIO_TIMEOUT_MS).asObject
        } catch (e: ApiException) {
            throw StremioException(if (e.code == ApiException.NETWORK) StremioFailure.Network else if (e.status in REFUSED) StremioFailure.Credentials else StremioFailure.Other)
        }
        val error = res?.obj("error")
        if (error != null) {
            val wrong = error.bool("wrongPass") == true || error.bool("wrongEmail") == true || error.int("code") in WRONG_CODES
            throw StremioException(if (wrong) StremioFailure.Credentials else StremioFailure.Other)
        }
        return res?.get("result") ?: throw StremioException(StremioFailure.Other)
    }

    override suspend fun write(bundle: MigrationBundle, categories: Set<MigrationCategory>, onProgress: (Int, Int) -> Unit): MigrationReport {
        profileState.profile ?: throw ApiException(ApiException.NO_PROFILE)
        return writer.write(bundle, categories, onProgress).also {
            // « Reprendre » et « Ma liste » reflètent l'import tout de suite (une panne n'annule pas le bilan).
            if (it.total > 0) runCatching { library.refresh() }.rethrowCancellation()
        }
    }

    private suspend fun resolve(type: MediaType, ref: MigrationRef, title: String): TitleSummary? {
        ref.tmdb?.let { id -> return summaryOf(type, id.toString()) ?: TitleSummary(id.toString(), type, title) }
        return ref.imdb?.let { find(it, "imdb_id", type)?.copy(imdbId = it) } ?: ref.tvdb?.let { find(it.toString(), "tvdb_id", type) }
    }

    private suspend fun summaryOf(type: MediaType, id: String): TitleSummary? =
        try { tmdb.summary(type, id) } catch (e: ApiException) { if (e.status == 404) null else throw e }

    private suspend fun find(id: String, source: String, type: MediaType): TitleSummary? {
        val res = try {
            tmdb.get("find/$id", mapOf("external_source" to source))
        } catch (e: ApiException) {
            if (e.status == 404) return null else throw e
        }
        val row = res.objects(if (type == MediaType.Movie) "movie_results" else "tv_results").firstOrNull() ?: return null
        return TmdbMapper.summary(row, profileState.locale, type, profileState.strings.untitled)
    }

    private suspend fun cinemetaVideos(imdb: String): List<BitfieldVideo> {
        val res = try {
            api.thirdParty("$CINEMETA${imdb.encodeURLPathPart()}.json").asObject
        } catch (e: ApiException) {
            if (e.status == 404) null else throw e
        }
        return res?.obj("meta")?.objects("videos").orEmpty().mapNotNull { v ->
            v.str("id")?.let { BitfieldVideo(it, v.int("season"), v.int("episode") ?: v.int("number"), v.str("released")) }
        }
    }

    /** `imported` : le serveur garde la position sans compter de temps de visionnage. */
    private suspend fun saveProgress(title: TitleSummary, episode: EpisodeRef?, positionSec: Long, durationSec: Long) {
        val pid = profileState.profile?.id ?: throw ApiException(ApiException.NO_PROFILE)
        val body = buildJsonObject {
            put("type", RealLibraryRepository.kind(title.type))
            put("tmdbId", title.id.toLong())
            episode?.let { put("season", it.season); put("episode", it.episode) }
            put("positionSec", positionSec)
            put("durationSec", durationSec)
            put("imported", true)
        }
        api.userUnit("/profiles/${pid.encodeURLPathPart()}/progress", HttpMethod.Put, body, profileId = pid)
    }

    private companion object {
        const val STREMIO_API = "https://api.strem.io/api/"
        const val CINEMETA = "https://v3-cinemeta.strem.io/meta/series/"
        const val STREMIO_TIMEOUT_MS = 30_000L
        val REFUSED = setOf(400, 401, 403)
        val WRONG_CODES = setOf(2, 3)
    }
}
