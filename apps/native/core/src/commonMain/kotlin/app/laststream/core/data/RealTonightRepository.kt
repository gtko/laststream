package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.int
import app.laststream.core.model.CivilDate
import app.laststream.core.model.MediaType
import app.laststream.core.model.Pick
import app.laststream.core.model.PickCard
import app.laststream.core.model.PickDetail
import app.laststream.core.model.PickFilters
import app.laststream.core.model.PickReply
import app.laststream.core.model.PickSession
import app.laststream.core.model.PickTitle
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneFilm
import app.laststream.core.model.Scenes
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.core.repo.TonightRepository
import app.laststream.core.tmdb.DiscoveryMapper
import app.laststream.core.tmdb.TmdbMapper
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * « Ce soir ? » et « Scènes cultes » sur l'API : piles TMDB discover (une page de tête et deux pages tirées plus loin,
 * mélangées par tranches de 8), séances du foyer (`/user/profiles/:id/pick`), scènes résolues par `find` (IMDb) et moment
 * de la réplique par `/lt/quote`. Scènes vues : réglage local de l'appareil, comme le localStorage du web.
 */
class RealTonightRepository(
    private val api: ApiClient,
    private val tmdb: TmdbClient,
    private val profileState: ProfileState,
    private val settings: Settings,
    private val random: (Int) -> Int,
) : TonightRepository {

    private val films = HashMap<String, SceneFilm?>()

    override suspend fun deck(filters: PickFilters, today: CivilDate): List<PickTitle> = coroutineScope {
        val seg = TmdbMapper.typeSegment(filters.media)
        val first = tmdb.get("discover/$seg", Pick.discoverParams(filters, 1, today))
        val pages = minOf(first.int("total_pages") ?: 1, 12)
        val extra = (2..pages).toMutableList().also { shuffleInPlace(it) }.take(2)
        val more = extra.map { p -> async { runCatching { tmdb.get("discover/$seg", Pick.discoverParams(filters, p, today)) }.getOrNull() } }.awaitAll()
        val kid = profileState.kidMaxAge != null
        val all = (listOf(first) + more.filterNotNull()).flatMap { page ->
            (page["results"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { DiscoveryMapper.pickTitle(it, filters.media, profileState.locale) }
        }.distinctBy { it.key }.filter { !kid || it.genreIds.any { g -> g in KID_GENRES } }
        all.chunked(8).flatMap { it.toMutableList().also(::shuffleInPlace) }.take(DECK_SIZE)
    }

    private fun <T> shuffleInPlace(list: MutableList<T>) {
        for (i in list.size - 1 downTo 1) {
            val j = random(i + 1)
            val tmp = list[i]
            list[i] = list[j]
            list[j] = tmp
        }
    }

    override suspend fun detail(title: TitleSummary): PickDetail =
        runCatching { DiscoveryMapper.pickDetail(tmdb.get("${TmdbMapper.typeSegment(title.type)}/${title.id}"), title.type) }.getOrDefault(PickDetail())

    private fun pid(): String? = profileState.profile?.takeIf { !it.kid }?.id
    private fun base(pid: String) = "/profiles/${pid.encodeURLPathPart()}/pick"

    override suspend fun session(): PickSession? {
        val pid = pid() ?: return null
        return runCatching { api.user(base(pid), PickReply.serializer(), profileId = pid).session }.getOrNull()
    }

    override suspend fun startSession(filters: PickFilters, deck: List<PickTitle>): Result<PickSession> = send { pid ->
        val body = buildJsonObject {
            putJsonObject("filters") {
                put("media", if (filters.media == MediaType.Series) "tv" else "movie")
                filters.mood?.let { put("mood", it) }
                filters.length?.let { put("length", it) }
            }
            putJsonArray("deck") { deck.map(::toCard).forEach { add(api.encode(PickCard.serializer(), it)) } }
        }
        api.user(base(pid), PickReply.serializer(), HttpMethod.Post, body, profileId = pid).session
    }

    override suspend fun joinSession(id: String): Result<PickSession> = send { pid ->
        api.user(base(pid) + "/" + id.encodeURLPathPart() + "/join", PickReply.serializer(), HttpMethod.Post, profileId = pid).session
    }

    override suspend fun voteSession(id: String, votes: Map<String, Int>): Result<PickSession> = send { pid ->
        val body = buildJsonObject {
            putJsonArray("votes") { votes.forEach { (k, v) -> add(buildJsonObject { put("k", k); put("v", v) }) } }
        }
        api.user(base(pid) + "/" + id.encodeURLPathPart() + "/votes", PickReply.serializer(), HttpMethod.Post, body, profileId = pid).session
    }

    override suspend fun endSession(id: String): Result<Unit> = runCatching {
        val pid = pid() ?: throw ApiException(ApiException.NO_PROFILE)
        api.userUnit(base(pid) + "/" + id.encodeURLPathPart(), HttpMethod.Delete, profileId = pid)
    }.rethrowCancellation()

    private suspend fun send(block: suspend (String) -> PickSession?): Result<PickSession> = runCatching {
        val pid = pid() ?: throw ApiException(ApiException.NO_PROFILE)
        block(pid) ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }.rethrowCancellation()

    override fun sessionTitles(session: PickSession): List<PickTitle> = session.deck.map(::fromCard)

    override suspend fun sceneFilm(def: SceneDef): SceneFilm? {
        if (films.containsKey(def.id)) return films[def.id]
        val byImdb = DiscoveryMapper.sceneFilm(def, tmdb.get("find/${def.imdb}", mapOf("external_source" to "imdb_id")), profileState.locale)
        val film = byImdb ?: def.t?.let { t ->
            DiscoveryMapper.sceneFilm(def, tmdb.get("search/movie", mapOf("query" to t, "primary_release_year" to def.year.toString())), profileState.locale)
        }
        films[def.id] = film
        return film
    }

    override suspend fun sceneMoment(film: SceneFilm): Double? {
        for ((query, language) in Scenes.queries(film.def)) {
            locate(query, language, film.title.id)?.let { return it }
        }
        return null
    }

    /** Une recherche `/lt/quote` (réponse partagée par tous en cache serveur 30 jours). */
    private suspend fun locate(query: String, language: String, tmdbId: String): Double? = runCatching {
        val body = buildJsonObject {
            put("query", query)
            put("language", language)
            putJsonArray("candidates") { add(buildJsonObject { put("id", tmdbId.toLong()); put("type", "movie") }) }
        }
        DiscoveryMapper.quoteMoment(api.ltPost("quote", body, QUOTE_TIMEOUT_MS) as? JsonObject, tmdbId)
    }.rethrowCancellation().getOrNull()

    override fun seenScenes(): Map<String, Long> {
        val raw = settings.get(SEEN_KEY) ?: return emptyMap()
        val obj = runCatching { api.json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return emptyMap()
        return obj.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.longOrNull?.let { k to it } }.toMap()
    }

    override fun markSceneSeen(id: String, at: Long) {
        val seen = Scenes.freshSeen(seenScenes(), at) + (id to at)
        settings.set(SEEN_KEY, JsonObject(seen.mapValues { JsonPrimitive(it.value) }).toString())
    }

    companion object {
        const val DECK_SIZE = 30
        const val SEEN_KEY = "laststream.scenes.seen"
        private const val QUOTE_TIMEOUT_MS = 45_000L
        private val KID_GENRES = setOf(16, 10751, 10762)
        private val IMAGE = Regex("""^/[A-Za-z0-9_-]{1,80}\.(jpg|png|webp)$""")

        /** Carte de séance d'un titre (mêmes gardes que `toCard` du web). */
        fun toCard(it: PickTitle): PickCard = PickCard(
            k = it.key,
            n = it.title.title.take(200).ifEmpty { "?" },
            p = app.laststream.core.tmdb.TmdbImages.pathOf(it.title.posterUrl)?.takeIf(IMAGE::matches),
            b = app.laststream.core.tmdb.TmdbImages.pathOf(it.title.backdropUrl)?.takeIf(IMAGE::matches),
            y = it.title.year?.toString()?.takeIf { y -> y.length == 4 },
        )

        /** Titre minimal reconstruit depuis une carte de séance. */
        fun fromCard(c: PickCard): PickTitle {
            val type = if (c.k.startsWith("tv:")) MediaType.Series else MediaType.Movie
            val t = TitleSummary(
                c.k.substringAfter(':'), type, c.n, c.y?.toIntOrNull(),
                posterUrl = app.laststream.core.tmdb.TmdbImages.medium(c.p), backdropUrl = app.laststream.core.tmdb.TmdbImages.large(c.b),
            )
            return PickTitle(t)
        }
    }
}
