package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.int
import app.laststream.core.api.isoDay
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.Episode
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.tmdb.HomeRows
import app.laststream.core.tmdb.MIN_ITEMS
import app.laststream.core.tmdb.MovieAvailability
import app.laststream.core.tmdb.MovieAvailabilityRules
import app.laststream.core.tmdb.ROW_MAX
import app.laststream.core.tmdb.RowContext
import app.laststream.core.tmdb.RowDef
import app.laststream.core.tmdb.RowSource
import app.laststream.core.tmdb.SeriesEpisodes
import app.laststream.core.tmdb.ServerEpisodes
import app.laststream.core.tmdb.Titles
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject

/**
 * Catalogue : accueil (mêmes rangées que le web), pages Films et Séries, recherche, tendances, fiche détaillée et
 * épisodes. Données TMDB relayées par `/lt/tmdb` ; numérotation des épisodes du serveur (`/lt/series/:id/episodes`).
 */
class RealCatalogRepository(
    private val api: ApiClient,
    private val tmdb: TmdbClient,
    private val profileState: ProfileState,
    private val library: RealLibraryRepository,
    private val clock: () -> Long,
    /** Ce que l'accueil peut proposer à ce profil ([HomeVisibility]). */
    private val visibility: suspend () -> (TitleSummary) -> Boolean = { { true } },
) : CatalogRepository {

    private val episodesMutex = Mutex()
    private val episodesCache = LinkedHashMap<String, SeriesEpisodes>()
    private val availMutex = Mutex()
    private val availCache = LinkedHashMap<String, MovieAvailability>()

    private fun ctx() = profileState.locale
    private fun strings() = profileState.strings
    private fun today() = isoDay(clock())
    private fun rowContext() = RowContext(ctx().region, today(), profileState.kidMaxAge)
    private val lang get() = strings().code

    override suspend fun home(): List<HomeRow> = coroutineScope {
        val kid = profileState.kidMaxAge != null
        val hero = async { if (kid) Result.success(emptyList()) else attempt { heroItems() } }
        val rows = HomeRows.homeRows(rowContext(), kid).map { def -> async { attempt { loadRow(def) } } }
        val shown = async { visibility() }
        val cont = library.continueWatching.value.filter(shown.await())
        val results = rows.awaitAll()
        val heroItems = hero.await().getOrNull().orEmpty()
        val loaded = results.mapNotNull { it.getOrNull() }
        // Tout est en panne (serveur injoignable, config absente) : l'erreur remonte pour que l'écran propose de réessayer.
        if (loaded.isEmpty() && heroItems.isEmpty()) results.firstNotNullOfOrNull { it.exceptionOrNull() }?.let { throw it }
        val visible = shown.await()
        buildList {
            val hero8 = heroItems.filter(visible)
            if (hero8.isNotEmpty()) add(HomeRow("hero", if (lang == "en") "Featured" else "À la une", hero8, RowStyle.Hero))
            if (cont.isNotEmpty()) add(HomeRow("continue", strings().continueWatching, cont, RowStyle.Continue))
            addAll(dedupe(loaded.onlyShown(visible)))
        }
    }

    override suspend fun movies(): List<HomeRow> = hub(HomeRows.MOVIES_HUB)

    override suspend fun series(): List<HomeRow> = hub(HomeRows.SERIES_HUB)

    private suspend fun hub(ids: List<String>): List<HomeRow> = coroutineScope {
        val results = ids.mapNotNull { HomeRows.byId(it) }.map { async { attempt { loadRow(it) } } }.awaitAll()
        val loaded = results.mapNotNull { it.getOrNull() }
        if (loaded.isEmpty()) results.firstNotNullOfOrNull { it.exceptionOrNull() }?.let { throw it }
        loaded.onlyShown(visibility())
    }

    /** Rangées sans les titres écartés par le profil ; une rangée vidée disparaît. */
    private fun List<HomeRow>.onlyShown(visible: (TitleSummary) -> Boolean): List<HomeRow> =
        map { it.copy(items = it.items.filter(visible)) }.filter { it.items.isNotEmpty() }

    override suspend fun search(query: String): List<TitleSummary> {
        val q = query.trim()
        if (q.length < 2) return emptyList()
        val page = tmdb.get("search/multi", mapOf("query" to q, "include_adult" to "false", "page" to "1"))
        val kid = profileState.kidMaxAge != null
        return page.objects("results")
            .filter { !kid || kidGenreOk(it) }
            .mapNotNull { TmdbMapper.summary(it, ctx(), null, strings().untitled) }
            .distinctBy { it.type to it.id }
    }

    override suspend fun trending(): List<TitleSummary> {
        val today = today()
        return filterAvailable(
            trendingReleased("trending/all/week", null, today, requireBackdrop = false),
            today,
            cinema = false,
        )
    }

    override suspend fun detail(type: MediaType, id: String): TitleDetail = coroutineScope {
        val seg = TmdbMapper.typeSegment(type)
        val append = (if (type == MediaType.Series) "videos,images,credits,external_ids,content_ratings" else "videos,images,credits,external_ids,release_dates") +
            ",recommendations,similar,translations,watch/providers"
        val canon = if (type == MediaType.Series) async { runCatching { seriesEpisodes(id) }.getOrNull() } else null
        val raw = tmdb.get(
            "$seg/$id",
            mapOf("append_to_response" to append, "include_image_language" to Titles.IMAGE_LANGS, "include_video_language" to "${ctx().lang},en,null"),
        )
        val colDef = if (type == MediaType.Movie) {
            raw.obj("belongs_to_collection")?.long("id")?.takeIf { it > 0 }?.let { colId -> async { loadCollection(colId, id) } }
        } else null
        val detail = TmdbMapper.detail(raw, type, ctx(), strings(), today())
        val seasons = canon?.await()?.seasons?.takeIf { it.isNotEmpty() } ?: detail.seasons
        val col = colDef?.await()
        detail.copy(
            seasons = seasons,
            inMyList = library.isInList(type, id),
            collectionId = col?.first ?: detail.collectionId,
            collectionName = col?.second ?: detail.collectionName,
            collection = col?.third ?: detail.collection,
        )
    }

    private suspend fun loadCollection(colId: Long, currentId: String): Triple<String, String?, List<TitleSummary>>? {
        val c = runCatching { tmdb.get("collection/$colId") }.rethrowCancellation().getOrNull() ?: return null
        val parts = TmdbMapper.collectionParts(c, currentId, ctx(), today(), strings().untitled)
        if (parts.size < 2) return null
        return Triple(colId.toString(), c.str("name"), parts)
    }

    override suspend fun clearCache() = api.clearCache()

    override suspend fun episodes(seriesId: String, season: Int): List<Episode> = coroutineScope {
        val progress = async { runCatching { library.titleProgress(MediaType.Series, seriesId) }.getOrDefault(emptyList()) }
        val extra = async { withTimeoutOrNull(FILLERS_TIMEOUT_MS) { fillers(seriesId) }.orEmpty() }
        val list = runCatching { seriesEpisodes(seriesId).season(season) }.getOrNull()?.takeIf { it.isNotEmpty() }
            ?: TmdbMapper.seasonEpisodes(tmdb.get("tv/$seriesId/season/$season"), season, strings())
        val fillers = extra.await()
        val bySeasonEp = progress.await().associateBy { it.season to it.episode }
        list.map { it.copy(filler = fillers["${it.season}:${it.number}"]) }.map { e ->
            val p = bySeasonEp[e.season to e.number] ?: return@map e
            val ratio = if (p.durationSec > 0) (p.positionSec / p.durationSec).toFloat().coerceIn(0f, 1f) else null
            e.copy(progress = ratio, watched = p.finished || (ratio ?: 0f) > 0.95f, positionSec = RealLibraryRepository.resumeOf(p))
        }
    }

    /** Épisodes filler et récap d'un anime (`GET /lt/series/:id/fillers`), « saison:épisode » vers `filler` ou `recap`. */
    private suspend fun fillers(seriesId: String): Map<String, String> {
        val raw = attempt { api.lt("series/$seriesId/fillers", mapOf("language" to ctx().tag)) as? JsonObject }.getOrNull()
        return raw?.objects("fillers").orEmpty().mapNotNull { f ->
            val kind = f.str("kind")?.takeIf { it == "filler" || it == "recap" } ?: return@mapNotNull null
            "${f.long("season") ?: return@mapNotNull null}:${f.long("episode") ?: return@mapNotNull null}" to kind
        }.toMap()
    }

    /** Saisons et épisodes canoniques du serveur (une lecture par série et par session). */
    suspend fun seriesEpisodes(seriesId: String): SeriesEpisodes {
        val key = "$seriesId|${ctx().tag}"
        episodesMutex.withLock { episodesCache[key] }?.let { return it }
        val raw = api.lt("series/$seriesId/episodes", mapOf("language" to ctx().tag)) as? JsonObject
            ?: throw app.laststream.core.api.ApiException(app.laststream.core.api.ApiException.INVALID_RESPONSE)
        val parsed = ServerEpisodes.parse(raw, strings())
        episodesMutex.withLock {
            episodesCache[key] = parsed
            while (episodesCache.size > 30) episodesCache.remove(episodesCache.keys.first())
        }
        return parsed
    }

    // ---------- Rangées ----------

    /** « À la une » : tendances de la semaine films et séries alternées (parité apps/web/src/ui/home.ts), avec logo localisé. */
    private suspend fun heroItems(): List<TitleSummary> = coroutineScope {
        val today = today()
        val filmsJob = async { attempt { filterAvailable(trendingReleased("trending/movie/week", MediaType.Movie, today), today, cinema = false) } }
        val seriesJob = async { attempt { trendingReleased("trending/tv/week", MediaType.Series, today).map { it.first } } }
        val films = filmsJob.await().getOrNull().orEmpty()
        val series = seriesJob.await().getOrNull().orEmpty()
        val picked = interleaveHero(films, series, HERO_SIZE).ifEmpty {
            attempt { filterAvailable(trendingReleased("trending/all/week", null, today), today, cinema = false) }
                .getOrNull().orEmpty().take(HERO_SIZE)
        }
        picked.map { t ->
            async {
                val raw = runCatching {
                    tmdb.get("${TmdbMapper.typeSegment(t.type)}/${t.id}", mapOf("append_to_response" to "images,translations", "include_image_language" to Titles.IMAGE_LANGS))
                }.getOrNull() ?: return@async t
                TmdbMapper.summary(raw, ctx(), t.type, strings().untitled) ?: t
            }
        }.awaitAll()
    }

    private suspend fun trendingReleased(
        path: String,
        forced: MediaType?,
        today: String,
        requireBackdrop: Boolean = true,
    ): List<Pair<TitleSummary, String?>> {
        val page = tmdb.get(path)
        return page.objects("results").mapNotNull { raw ->
            val type = TmdbMapper.typeOf(raw, forced) ?: return@mapNotNull null
            val date = raw.str("release_date") ?: raw.str("first_air_date")
            if (!MovieAvailabilityRules.releasedByDate(date, today)) return@mapNotNull null
            if (!HomeRows.passesQuality(raw, type)) return@mapNotNull null
            val summary = TmdbMapper.summary(raw, ctx(), forced, strings().untitled)
                ?.takeIf { !requireBackdrop || it.backdropUrl != null } ?: return@mapNotNull null
            summary to date
        }
    }

    /**
     * Filtre les films récents selon leur disponibilité réelle (parité `apps/web/src/ui/avail.ts`) :
     * - hors rangée cinéma : écarte les films uniquement en salle (sans source numérique/physique/TV/streaming) ;
     * - rangée cinéma (`cinema = true`) : ne garde que les films uniquement en salle.
     */
    private suspend fun filterAvailable(
        items: List<Pair<TitleSummary, String?>>,
        today: String,
        cinema: Boolean,
    ): List<TitleSummary> = coroutineScope {
        val region = ctx().region
        items.map { (item, date) ->
            async { keepIfAvailable(item, date, region, today, cinema) }
        }.awaitAll().filterNotNull()
    }

    private suspend fun keepIfAvailable(
        item: TitleSummary,
        date: String?,
        region: String,
        today: String,
        cinema: Boolean,
    ): TitleSummary? {
        if (item.type != MediaType.Movie) return if (cinema) null else item
        if (!cinema && !MovieAvailabilityRules.needsCheck(date, today)) return item
        val av = movieAvailability(item.id, region, today)
        val keep = when {
            av == null -> !cinema
            cinema -> !av.available && av.cinemaSince != null
            else -> av.available
        }
        return if (keep) item else null
    }

    private suspend fun movieAvailability(movieId: String, region: String, today: String): MovieAvailability? {
        val key = "$movieId|$region|$today"
        availMutex.withLock { availCache[key] }?.let { return it }
        val raw = runCatching {
            tmdb.get("movie/$movieId", mapOf("append_to_response" to "release_dates,watch/providers"))
        }.rethrowCancellation().getOrNull() ?: return null
        val av = MovieAvailabilityRules.fromTmdbMovie(raw, region, today)
        availMutex.withLock {
            availCache[key] = av
            while (availCache.size > 200) availCache.remove(availCache.keys.first())
        }
        return av
    }

    private fun interleaveHero(films: List<TitleSummary>, series: List<TitleSummary>, max: Int): List<TitleSummary> {
        val out = mutableListOf<TitleSummary>()
        val seen = HashSet<Pair<MediaType, String>>()
        val limit = maxOf(films.size, series.size)
        for (i in 0 until limit) {
            if (out.size >= max) break
            films.getOrNull(i)?.let { if (out.size < max && seen.add(it.type to it.id)) out += it }
            series.getOrNull(i)?.let { if (out.size < max && seen.add(it.type to it.id)) out += it }
        }
        return out
    }

    private suspend fun loadRow(def: RowDef): HomeRow? {
        val today = today()
        val items: List<TitleSummary> = when (val src = def.source) {
            is RowSource.Discover -> loadDiscoverRow(def, src, today)
            is RowSource.TmdbList -> loadListRow(def, src, today)
            is RowSource.Top10 -> loadTop10Row(src)
            RowSource.Libres -> libres()
        }
        val unique = items.distinctBy { it.type to it.id }.take(ROW_MAX)
        if (unique.size < minOf(def.minItems, MIN_ITEMS)) return null
        return HomeRow(def.id, def.title(lang), unique, def.style)
    }

    private suspend fun loadDiscoverRow(def: RowDef, src: RowSource.Discover, today: String): List<TitleSummary> {
        val page = tmdb.get("discover/${TmdbMapper.typeSegment(src.type)}", src.params(rowContext()))
        val raw = page.objects("results").filter { HomeRows.keep(it, src.type, def, today, generic = false) }
            .mapNotNull { r -> TmdbMapper.summary(r, ctx(), src.type, strings().untitled)?.let { it to r.str("release_date") } }
        return applyRowAvailability(def, raw, today)
    }

    private suspend fun loadListRow(def: RowDef, src: RowSource.TmdbList, today: String): List<TitleSummary> {
        val page = tmdb.get(src.path)
        val raw = page.objects("results").mapNotNull { r ->
            val t = TmdbMapper.typeOf(r, src.type) ?: return@mapNotNull null
            if (!HomeRows.keep(r, t, def, today, generic = true)) null
            else TmdbMapper.summary(r, ctx(), src.type, strings().untitled)?.let { it to r.str("release_date") }
        }
        return applyRowAvailability(def, raw, today)
    }

    private suspend fun loadTop10Row(src: RowSource.Top10): List<TitleSummary> {
        val forced = if (src.scope == "tv") MediaType.Series else if (src.scope == "movie") MediaType.Movie else null
        val page = api.lt("top10/${src.scope}", mapOf("page" to "1", "region" to ctx().region, "language" to ctx().tag)) as? JsonObject
        return TmdbMapper.results(page, ctx(), forced).take(10)
    }

    private suspend fun applyRowAvailability(def: RowDef, raw: List<Pair<TitleSummary, String?>>, today: String): List<TitleSummary> =
        if (def.upcoming && !def.cinema) raw.map { it.first } else filterAvailable(raw, today, def.cinema)

    /** Classiques libres : identifiants TMDB du serveur, fiches lues une à une (en cache, 6 en vol au plus). */
    private suspend fun libres(): List<TitleSummary> = coroutineScope {
        val page = api.lt("libres", mapOf("page" to "1")) as? JsonObject
        val ids = page?.objects("results").orEmpty().mapNotNull { it.long("tmdb") }.take(LIBRES_MAX)
        ids.map { id -> async { runCatching { tmdb.summary(MediaType.Movie, id.toString()) }.getOrNull() } }.awaitAll().filterNotNull()
    }

    /** Un titre apparaît au plus deux fois sur la page. */
    private fun dedupe(rows: List<HomeRow>): List<HomeRow> {
        val seen = mutableMapOf<String, Int>()
        return rows.mapNotNull { row ->
            val kept = row.items.filter { t ->
                val k = "${t.type}:${t.id}"
                val n = seen[k] ?: 0
                if (n >= 2) false else { seen[k] = n + 1; true }
            }
            if (kept.size < minOf(row.items.size, MIN_ITEMS / 2)) null else row.copy(items = kept)
        }
    }

    private fun kidGenreOk(raw: JsonObject): Boolean {
        val ids = (raw["genre_ids"] as? kotlinx.serialization.json.JsonArray).orEmpty()
            .mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content?.toIntOrNull() }
        return ids.any { it == 16 || it == 10751 || it == 10762 }
    }

    /** Une rangée en panne ne s'affiche pas (comme le web) ; l'annulation remonte toujours. */
    private suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }

    companion object {
        const val HERO_SIZE = 8
        const val LIBRES_MAX = 12
        const val FILLERS_TIMEOUT_MS = 2_000L
    }
}
