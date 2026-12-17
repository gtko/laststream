package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.objects
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvLogos
import app.laststream.core.model.TvRank
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvShowMatch
import app.laststream.core.repo.TvRepository
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

/**
 * Espace TV sur l'API de prod, mêmes appels que apps/web/src/data/showsApi.ts : catalogue `lt/tv/channels` (pays et
 * langue du profil), guide `lt/tv/epg` par tranches de 8 h et 40 chaînes, émissions `lt/tmdb/discover/tv`, replay
 * `lt/tmdb/tv/{id}/watch/providers`. Les adresses de lecture sont celles du catalogue (relais signé du serveur quand il
 * en annonce un), sans autre relais.
 */
class RealTvRepository(
    private val api: ApiClient,
    private val tmdb: TmdbClient,
    private val state: ProfileState,
    private val clock: () -> Long,
) : TvRepository {
    private val country: String get() = state.locale.region

    override suspend fun channels(): List<TvChannel> {
        val q = mapOf("country" to country, "page" to "1", "limit" to "500")
        val raw = try {
            api.lt("tv/channels", q + ("language" to lang3(state.locale.lang)))
        } catch (e: ApiException) {
            if (e.status != 400) throw e
            api.lt("tv/channels", q) // filtre de langue refusé : liste du pays
        }
        val hls = { url: String, sig: String -> api.ltUrl("tv/hls", mapOf("u" to url, "s" to sig)) }
        val ranked = TvRank.rank(TvJson.channelList(raw).mapNotNull { TvJson.channel(it, hls) }, country)
        return TvLogos.backfillLogos(ranked)
    }

    override suspend fun programs(epgIds: List<String>, fromSec: Long, toSec: Long): List<EpgProgram> = coroutineScope {
        val jobs = buildList {
            var t = fromSec
            while (t < toSec) {
                val end = minOf(t + SLICE_SEC, toSec)
                val from = t
                epgIds.chunked(IDS_PER_CALL).forEach { ids ->
                    add(async { runCatching { epg(ids, from, end) }.rethrowCancellation().getOrDefault(emptyList()) })
                }
                t = end
            }
        }
        jobs.awaitAll().flatten().distinctBy { it.channelId + "|" + it.start }
    }

    private suspend fun epg(ids: List<String>, from: Long, to: Long): List<EpgProgram> =
        TvJson.programs(api.lt("tv/epg", mapOf("ids" to ids.joinToString(","), "from" to from.toString(), "to" to to.toString())))

    override suspend fun guide(): TvGuide {
        val main = TvRank.mainChannels(channels(), country)
        val now = clock() / 1000
        return TvGuide(main, programs(main.map { it.epgId }, now - 3600, now + GUIDE_HOURS * 3600))
    }

    private suspend fun discover(params: Map<String, String>): List<TvShow> =
        runCatching { tmdb.get("discover/tv", params + ("with_origin_country" to country) + ("sort_by" to "popularity.desc")) }
            .rethrowCancellation().getOrNull()?.objects("results")?.mapNotNull(TvJson::show).orEmpty()

    override suspend fun shows(): List<TvShow> = coroutineScope {
        val guide = async { runCatching { guide() }.rethrowCancellation().getOrNull() }
        val pages = (1..FIRST_PAGES).map { p -> async { discover(mapOf("with_type" to SHOW_TYPES, "page" to p.toString())) } }
        val genres = async { discover(mapOf("with_genres" to SHOW_GENRES, "page" to "1")) }
        val found = (pages + genres).awaitAll().flatten().distinctBy { it.id }
        val g = guide.await()
        val now = clock() / 1000
        val withAirings = if (g == null) found else found.map { it.copy(airings = TvShowMatch.airingsFor(it.name, g, now)) }
        TvShowMatch.sortShows(withAirings, now)
    }

    override suspend fun replay(shows: List<TvShow>): List<TvShow> = coroutineScope {
        shows.take(REPLAY_CANDIDATES).map { s ->
            async {
                runCatching { tmdb.get("tv/${s.id}/watch/providers") }.rethrowCancellation().getOrNull()
                    ?.let { TvJson.freeOffer(it, country) }?.let { s.copy(replay = it) }
            }
        }.awaitAll().filterNotNull().take(REPLAY_MAX)
    }

    companion object {
        private const val GUIDE_HOURS = 40L
        /** Le serveur limite chaque requête de guide à 8 h. */
        private const val SLICE_SEC = 8 * 3600L
        private const val IDS_PER_CALL = 40
        /** Types TMDB (`with_type`) : 1 actualités, 3 téléréalité, 5 talk-shows, 0 documentaires. */
        private const val SHOW_TYPES = "1|3|5|0"
        /** Genres TMDB téléréalité, talk-show, actualités. */
        private const val SHOW_GENRES = "10764|10767|10763"
        private const val FIRST_PAGES = 3
        private const val REPLAY_CANDIDATES = 18
        private const val REPLAY_MAX = 12
        private val LANG3 = mapOf("fr" to "fra", "en" to "eng", "es" to "spa", "de" to "deu", "it" to "ita", "pt" to "por", "nl" to "nld")

        /** Code de langue au format du serveur (ISO 639-3) : « fr » → « fra ». */
        fun lang3(code: String): String = code.lowercase().substringBefore('-').let { LANG3[it] ?: it }
    }
}
