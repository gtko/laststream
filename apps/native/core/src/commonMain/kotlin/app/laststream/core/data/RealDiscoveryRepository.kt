package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.bool
import app.laststream.core.api.int
import app.laststream.core.api.isoDay
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.parseIsoMillis
import app.laststream.core.api.str
import app.laststream.core.model.CalEvent
import app.laststream.core.model.Calendar
import app.laststream.core.model.CivilDate
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.Discover
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.EditorialRow
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonPage
import app.laststream.core.model.RowStyle
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleRating
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchProvider
import app.laststream.core.model.WatchedTitle
import app.laststream.core.model.YearPlay
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.core.tmdb.DiscoveryMapper
import app.laststream.core.tmdb.MovieAvailabilityRules
import app.laststream.core.tmdb.TmdbImages
import app.laststream.core.tmdb.TmdbMapper
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Pages de découverte sur l'API : requêtes TMDB (`/lt/tmdb`), historique, lectures de l'année, notes et suivis du profil
 * (`/user/profiles/:id/…`), sélection IA de la semaine (`/lt/editorial`). Les sorties de la semaine sont dans [WeekLoader].
 */
class RealDiscoveryRepository(
    private val api: ApiClient,
    private val tmdb: TmdbClient,
    private val profileState: ProfileState,
    private val clock: () -> Long,
) : DiscoveryRepository {

    private val ctx get() = profileState.locale
    private fun today(): CivilDate = CivilDate.parse(isoDay(clock())) ?: CivilDate(1970, 1, 1)
    private fun pid(): String = profileState.profile?.id ?: throw ApiException(ApiException.NO_PROFILE)
    private fun base(pid: String) = "/profiles/${pid.encodeURLPathPart()}"
    private suspend fun userJson(path: String): JsonObject = pid().let { api.user(base(it) + path, JsonObject.serializer(), profileId = it) }
    private var servicesMemo: List<StreamingService>? = null
    private val week = WeekLoader(tmdb) { ctx }

    override suspend fun discover(query: DiscoverQuery, page: Int): List<TitleSummary> {
        val seg = TmdbMapper.typeSegment(query.media)
        return DiscoveryMapper.summaries(tmdb.get("discover/$seg", Discover.params(query, page, ctx.region, today())), ctx, query.media)
    }

    override suspend fun folderTitles(folder: CollectionFolder, page: Int): List<TitleSummary> = coroutineScope {
        val todayIso = today().iso
        val lists = folder.sources.mapNotNull { Collections.request(it, page, ctx.region, today())?.let { q -> it to q } }.map { (src, q) ->
            async {
                val raw = runCatching { tmdb.get(q.path, q.params) }.getOrNull() ?: return@async emptyList()
                val parts = if (q.path.startsWith("collection/")) raw.objects("parts").sortedBy { it.str("release_date") ?: "9999" } else raw.objects("results")
                parts.filter {
                    it.str("poster_path") != null &&
                        MovieAvailabilityRules.releasedByDate(it.str("release_date") ?: it.str("first_air_date"), todayIso)
                }.mapNotNull { TmdbMapper.summary(it, ctx, src.media) }
            }
        }.awaitAll()
        Collections.interleave(lists).distinctBy { it.type to it.id }
    }

    override suspend fun services(): List<StreamingService> {
        servicesMemo?.let { return it }
        val providers = coroutineScope {
            listOf("movie", "tv").map { t -> async { runCatching { tmdb.get("watch/providers/$t", mapOf("watch_region" to ctx.region)) }.getOrNull() } }.awaitAll()
        }.filterNotNull().flatMap { page ->
            page.objects("results").mapNotNull { p ->
                val id = p.int("provider_id") ?: return@mapNotNull null
                WatchProvider(id, p.str("provider_name") ?: "", p.str("logo_path"), p.int("display_priority") ?: 999)
            }
        }
        if (providers.isEmpty()) throw ApiException(ApiException.INVALID_RESPONSE)
        return Discover.services(providers) { TmdbImages.medium(it) }.also { servicesMemo = it }
    }

    override suspend fun serviceRows(slug: String, media: MediaType): List<HomeRow> = coroutineScope {
        val svc = services().firstOrNull { it.slug == slug } ?: return@coroutineScope emptyList()
        val seg = TmdbMapper.typeSegment(media)
        Discover.serviceRows(media, today()).map { def ->
            async {
                val page = runCatching { tmdb.get("discover/$seg", Discover.serviceParams(svc, def, ctx.region)) }.getOrNull()
                val items = DiscoveryMapper.summaries(page, ctx, media)
                if (items.size < 4) null else HomeRow(def.key, def.key, items, if (def.land) RowStyle.Landscape else RowStyle.Posters)
            }
        }.awaitAll().filterNotNull()
    }

    override suspend fun person(id: String): PersonPage {
        val raw = tmdb.get("person/$id", mapOf("append_to_response" to "combined_credits,images,external_ids"))
        val bioFallback = if (raw.str("biography") == null && ctx.tag != "en-US") {
            runCatching { tmdb.get("person/$id", mapOf("language" to "en-US")).str("biography") }
                .rethrowCancellation()
                .getOrNull()
        } else null
        return DiscoveryMapper.person(raw, ctx, today().iso, profileState.kidMaxAge != null, bioFallback)
    }

    override suspend fun personWhy(id: String, language: String): String? {
        val tmdbId = id.toLongOrNull()?.takeIf { it > 0 } ?: return null
        val body = buildJsonObject {
            put("tmdbId", tmdbId)
            put("language", language.ifBlank { ctx.tag })
        }
        return runCatching { (api.ltPost("person-why", body) as? JsonObject)?.str("text") }
            .rethrowCancellation()
            .getOrNull()
    }

    override suspend fun watchedTitles(): List<WatchedTitle> = userJson("/watched").objects("items").mapNotNull { o ->
        val id = o.long("tmdbId")?.toString() ?: return@mapNotNull null
        WatchedTitle(typeOf(o.str("type")), id, o.int("watched") ?: 0, o.str("lastWatchedAt")?.let(::parseIsoMillis) ?: 0L)
    }

    override suspend fun titleMeta(type: MediaType, id: String): TitleMeta? = runCatching {
        DiscoveryMapper.meta(tmdb.get("${TmdbMapper.typeSegment(type)}/$id", mapOf("append_to_response" to "credits")), type, ctx, profileState.strings.untitled)
    }.rethrowCancellation().getOrNull()

    override suspend fun yearPlays(year: Int): List<YearPlay> = userJson("/year/$year").objects("items").mapNotNull { o ->
        val id = o.long("tmdbId")?.toString() ?: return@mapNotNull null
        YearPlay(
            typeOf(o.str("type")), id, o.int("season") ?: 0, o.int("episode") ?: 0,
            ((o.num("watchedSec") ?: 0.0) / 60).toInt(), o.bool("finished") == true, o.str("at")?.let(::parseIsoMillis) ?: 0L,
        )
    }

    override suspend fun ratings(): List<TitleRating> = userJson("/ratings").objects("items").mapNotNull { o ->
        val id = o.long("tmdbId")?.toString() ?: return@mapNotNull null
        TitleRating(typeOf(o.str("type")), id, o.num("rating") ?: return@mapNotNull null)
    }

    override suspend fun setRating(title: TitleSummary, stars: Double?): Result<Unit> = runCatching {
        val pid = profileState.profile?.id ?: error("no_profile")
        val path = "/profiles/${pid.encodeURLPathPart()}/ratings/${RealLibraryRepository.kind(title.type)}/${title.id.encodeURLPathPart()}"
        val body = stars?.let {
            buildJsonObject {
                put("rating", it)
                if (title.title.isNotBlank()) put("title", title.title.trim().take(MAX_TITLE))
            }
        }
        api.userUnit(path, if (body == null) HttpMethod.Delete else HttpMethod.Put, body, profileId = pid)
    }.rethrowCancellation()

    override suspend fun calendar(from: CivilDate, to: CivilDate): List<CalEvent> = coroutineScope {
        val follows = userJson("/follows").objects("items")
        follows.map { f -> async { runCatching { followEvents(f, from.iso, to.iso) }.rethrowCancellation().getOrDefault(emptyList()) } }
            .awaitAll().flatten().let(Calendar::mergeEpisodes)
    }

    private suspend fun followEvents(f: JsonObject, from: String, to: String): List<CalEvent> {
        val id = f.long("tmdbId")?.toString() ?: return emptyList()
        return when (f.str("type")) {
            "person" -> DiscoveryMapper.personEvents(tmdb.get("person/$id/combined_credits"), f.str("name") ?: f.str("title") ?: "", from, to, ctx)
            "movie" -> {
                val raw = tmdb.get("movie/$id", mapOf("append_to_response" to "release_dates"))
                val show = TmdbMapper.summary(raw, ctx, MediaType.Movie) ?: return emptyList()
                DiscoveryMapper.movieEvents(raw, show, ctx.region, from, to)
            }
            else -> seriesEvents(id, from, to)
        }
    }

    /** Épisodes d'une série suivie : saisons qui peuvent diffuser dans la période (les trois dernières au plus). */
    private suspend fun seriesEvents(id: String, from: String, to: String): List<CalEvent> = coroutineScope {
        val raw = tmdb.get("tv/$id")
        val show = TmdbMapper.summary(raw, ctx, MediaType.Series) ?: return@coroutineScope emptyList()
        val seasons = raw.objects("seasons").filter { (it.int("season_number") ?: 0) > 0 }.sortedBy { it.int("season_number") }
        val wanted = seasons.filterIndexed { i, s ->
            val next = seasons.getOrNull(i + 1)?.str("air_date")
            (s.str("air_date") ?: "9999") <= to && (next == null || next >= from)
        }.takeLast(3)
        wanted.map { s -> async { runCatching { tmdb.get("tv/$id/season/${s.int("season_number")}") }.getOrNull() } }.awaitAll()
            .filterNotNull().flatMap { DiscoveryMapper.seasonEvents(it, show, from, to) }
    }

    override suspend fun editorial(): List<EditorialRow> = coroutineScope {
        val raw = runCatching { api.lt("editorial", mapOf("lang" to profileState.strings.code)) as? JsonObject }.rethrowCancellation().getOrNull()
        val used = HashSet<String>()
        raw?.objects("collections").orEmpty().take(EDITO_COLLECTIONS).map { col -> async { editorialRow(col) } }.awaitAll().filterNotNull().mapNotNull { row ->
            // Un titre n'apparaît que dans une collection.
            val items = row.items.filter { used.add(it.type.name + it.id) }
            if (items.size < EDITO_MIN) null else row.copy(items = items.take(EDITO_MAX))
        }
    }

    private suspend fun editorialRow(col: JsonObject): EditorialRow? {
        val id = col.str("id") ?: return null
        val title = col.str("title") ?: return null
        val media = when (col.str("type")) { "movie" -> MediaType.Movie; "tv" -> MediaType.Series; else -> return null }
        val params = col.obj("params").orEmpty().mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }.toMap()
        val date = if (media == MediaType.Series) "first_air_date" else "primary_release_date"
        val page = runCatching {
            tmdb.get("discover/${TmdbMapper.typeSegment(media)}", params + mapOf("$date.lte" to today().iso, "watch_region" to ctx.region, "with_watch_monetization_types" to "flatrate|free|ads|rent|buy"))
        }.rethrowCancellation().getOrNull() ?: return null
        return EditorialRow(id, title, col.str("pitch"), DiscoveryMapper.summaries(page, ctx, media))
    }

    override suspend fun weekReleases(today: CivilDate) = week.load(today, ctx.region)

    private fun typeOf(kind: String?): MediaType = if (kind == "series" || kind == "tv") MediaType.Series else MediaType.Movie

    companion object {
        const val MAX_TITLE = 200
        private const val EDITO_MIN = 8
        private const val EDITO_MAX = 20
        private const val EDITO_COLLECTIONS = 6
    }
}
