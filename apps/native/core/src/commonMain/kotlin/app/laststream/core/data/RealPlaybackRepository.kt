package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.str
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipInfo
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.repo.PlaybackRepository
import app.laststream.core.sources.PlaybackMapper
import app.laststream.core.sources.WhoAiMapper
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.coroutines.CancellationException

/**
 * Données du lecteur complet, comme apps/web/src/player (skip.ts, extsubs.ts) :
 * - repères de saut : `GET /{config}/lt/skip/{movie|series}/{tt…}/{saison}/{épisode}` (lastAddon : bases communautaires,
 *   analyse de l'épisode) et `POST /{config}/lt/skip/submit` pour les repères posés à la main ;
 * - sous-titres externes : extension OpenSubtitles v3 de Stremio (gratuite), interrogée et téléchargée par l'appareil,
 *   jamais relayée par le serveur.
 * Une panne (réseau, extension absente) donne une liste vide : le lecteur marche sans ces données.
 */
class RealPlaybackRepository(private val api: ApiClient, private val tmdb: TmdbClient) : PlaybackRepository {

    override suspend fun skipInfo(request: PlayRequest): SkipInfo = quiet(SkipInfo()) {
        val target = target(request) ?: return@quiet SkipInfo()
        PlaybackMapper.parseSkip(api.lt("skip/${target.type}/${target.imdb}/${target.season}/${target.episode}"))
    }

    override suspend fun submitSkip(request: PlayRequest, segment: SkipSegment, durationSec: Double): Result<Unit> = runCatching {
        val t = target(request) ?: throw ApiException("no_imdb", 404)
        val body = PlaybackMapper.skipSubmission(t.type, t.imdb, t.season, t.episode, segment, durationSec)
            ?: throw ApiException("invalid_segment", 400)
        api.ltPost("skip/submit", body)
        Unit
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun externalSubtitles(request: PlayRequest, language: String, filename: String?): List<SubtitleFile> = quiet(emptyList()) {
        val t = target(request) ?: return@quiet emptyList()
        val id = if (t.type == "series") "${t.imdb}:${t.season}:${t.episode}" else t.imdb
        val found = PlaybackMapper.parseSubtitles(api.external(PlaybackMapper.openSubtitlesUrl(t.type, id, filename)), "opensubtitles")
        PlaybackMapper.mergeSubtitles(listOf(found), language, filename.orEmpty())
    }

    override suspend fun subtitleText(file: SubtitleFile): String = quiet("") { api.externalText(file.url) }

    override suspend fun askWhoAi(request: WhoAiRequest): Result<WhoAiAnswer> = runCatching {
        val resp = api.ltPost("who-ai", WhoAiMapper.encodeRequest(request), timeoutMs = 30_000L)
        WhoAiMapper.parseAnswer(resp) ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }.onFailure { if (it is CancellationException) throw it }

    /** Titre visé par lastAddon : type, IMDb, saison et épisode (0 / 0 pour un film). */
    private data class Target(val type: String, val imdb: String, val season: Int, val episode: Int)

    private suspend fun target(request: PlayRequest): Target? {
        val t = request.title
        val imdb = t.imdbId?.takeIf { it.startsWith("tt") }
            ?: tmdb.get("${TmdbMapper.typeSegment(t.type)}/${t.id}/external_ids").str("imdb_id")?.takeIf { it.startsWith("tt") }
            ?: return null
        return if (t.type == MediaType.Series) Target("series", imdb, request.season ?: 1, request.episode ?: 1)
        else Target("movie", imdb, 0, 0)
    }

    private suspend fun <T> quiet(fallback: T, block: suspend () -> T): T =
        runCatching { block() }.onFailure { if (it is CancellationException) throw it }.getOrDefault(fallback)
}
