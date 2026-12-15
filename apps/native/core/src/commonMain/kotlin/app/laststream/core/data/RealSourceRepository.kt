package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.str
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.SourceRepository
import app.laststream.core.sources.DeviceTarget
import app.laststream.core.sources.StreamMapper
import app.laststream.core.sources.StreamsResponse
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject

/**
 * Sources d'un film ou d'un épisode, comme sources/load.ts du web :
 * 1. identifiant IMDb (TMDB `external_ids`) et, pour un épisode, son identifiant de flux canonique (`streamId` du serveur) ;
 * 2. `GET /{config}/stream/{movie|series}/{id}.json` : le serveur interroge les extensions Stremio installées par
 *    l'utilisateur (config du compte) et classe les flux ; une réponse partielle (`pending`) est relue un peu plus tard ;
 * 3. les extensions que le serveur n'a pas pu joindre (`deviceFetch`) sont interrogées directement par l'appareil.
 * Les liens renvoyés sont lus directement par le lecteur (lien de l'extension, ou `/play` qui redirige vers le lien
 * débridé) : aucun relais serveur. Non repris : torrents sans lien débridés sur l'appareil (clé de débrideur locale) et
 * serveurs de médias Plex/Jellyfin (réglés sur l'appareil dans l'app web, sans synchronisation de compte).
 */
class RealSourceRepository(
    private val api: ApiClient,
    private val tmdb: TmdbClient,
    private val catalog: RealCatalogRepository,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) : SourceRepository {

    override suspend fun streams(request: PlayRequest): List<StreamSource> = coroutineScope {
        val t = request.title
        val imdb = t.imdbId ?: imdbOf(t.type, t.id) ?: throw ApiException("no_imdb", 404)
        val (kind, id) = if (t.type == MediaType.Series) {
            val season = request.season ?: 1
            val episode = request.episode ?: 1
            val streamId = runCatching { catalog.seriesEpisodes(t.id).find(season, episode)?.streamId }
                .onFailure { if (it is CancellationException) throw it }.getOrNull()
            "series" to (streamId ?: "$imdb:$season:$episode")
        } else "movie" to imdb

        var res = StreamMapper.parseResponse(api.streams(kind, id))
        if (res.notYetDigital) return@coroutineScope emptyList()
        val device = async { fromDevice(res.deviceFetch) }
        // Réponse partielle : des extensions lentes répondent encore côté serveur ; on relit deux fois au plus.
        var tries = 0
        while (res.pending.isNotEmpty() && tries < PENDING_RETRIES) {
            pause(PENDING_WAIT_MS)
            tries++
            val next = runCatching { StreamMapper.parseResponse(api.streams(kind, id)) }
                .onFailure { if (it is CancellationException) throw it }.getOrNull() ?: break
            res = StreamsResponse(StreamMapper.merge(res.sources, next.sources), next.pending, res.deviceFetch)
        }
        StreamMapper.merge(res.sources, device.await())
    }

    /** Extensions interrogées depuis l'appareil, en parallèle ; une extension en panne ne donne rien. */
    private suspend fun fromDevice(targets: List<DeviceTarget>): List<StreamSource> = coroutineScope {
        targets.map { target ->
            async {
                runCatching { (api.external(target.url) as? JsonObject)?.let { StreamMapper.parseAddonStreams(it, target) } }
                    .onFailure { if (it is CancellationException) throw it }
                    .getOrNull().orEmpty()
            }
        }.awaitAll().flatten()
    }

    private suspend fun imdbOf(type: MediaType, id: String): String? =
        tmdb.get("${TmdbMapper.typeSegment(type)}/$id/external_ids").str("imdb_id")?.takeIf { it.startsWith("tt") }

    companion object {
        const val PENDING_RETRIES = 2
        const val PENDING_WAIT_MS = 2_500L
    }
}
