package app.laststream.ui.screens

import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.demo.DemoGraph
import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.model.*
import app.laststream.core.repo.*
import app.laststream.core.settings.InMemorySettings
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.PlayerState
import app.laststream.player.Track
import app.laststream.player.TrackKind
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File

/**
 * Catalogue factice des captures (celui du site, apps/site/guides-capture/mock-catalog.mjs) : « Les Gardiens du phare »
 * (film) et « La Côte des Murmures » (série), images locales du site en `file://`. Auth, réglages : ceux de [DemoGraph].
 */
class ScreenGraph(private val art: File?) : AppGraph {
    private val demo = DemoGraph(simulate = false)
    private fun img(path: String): String? = art?.resolve(path)?.takeIf { it.isFile }?.toURI()?.toString()

    private val similarIds = listOf(
        1003 to "Le Dernier Cartographe", 1007 to "Horizon vert", 1002 to "Nuit polaire", 1006 to "Le Chant des marées",
        1005 to "L’Écho du désert", 1020 to "Le Silence du marché", 1008 to "Les Clés de Sélène",
    )
    private val similar = similarIds.map { (id, t) -> TitleSummary(id.toString(), MediaType.Movie, t, 2025, posterUrl = img("titres/$id.webp"), backdropUrl = img("fonds/$id.webp")) }

    val movie = TitleSummary(
        "1001", MediaType.Movie, "Les Gardiens du phare", 2025,
        posterUrl = img("titres/1001.webp"), backdropUrl = img("fonds/1001.webp"), rating = 7.6,
        overview = "Sur une île battue par les tempêtes, deux gardiens découvrent que le phare veille sur bien plus qu’une côte.",
    )
    val series = TitleSummary(
        "2001", MediaType.Series, "La Côte des Murmures", 2024,
        posterUrl = img("titres/2001.webp"), backdropUrl = img("fonds/2001.webp"), rating = 8.1,
        overview = "Dans un port breton, une enquête sur un naufrage réveille les secrets de quatre familles.",
    )
    private val cast = listOf(
        CastMember("c1", "Léa Marchand", "Anne Kervella"), CastMember("c2", "Hugo Bernier", "Yann Le Goff"),
        CastMember("c3", "Camille Roux", "Maëlle"), CastMember("c4", "Thomas Ndiaye", "Le capitaine"),
        CastMember("c5", "Sarah Lemoine", "Gwen"), CastMember("c6", "Paul Garnier", "Le maire"),
        CastMember("c7", "Inès Haddad", "Lise"), CastMember("c8", "Marc Dubreuil", "Pierrick"),
    )
    private val continueList = MutableStateFlow(listOf(series.copy(progress = 0.35f, resumeSeason = 1, resumeEpisode = 3, resumePositionSec = 1010.0)))

    override val auth = demo.auth
    override val accounts = demo.accounts
    override val connections = demo.connections
    override val tonight = demo.tonight
    override val discovery = demo.discovery
    override val social = demo.social
    override val party = demo.party
    override val settings: Settings = InMemorySettings()
    /** « Qui est à l'écran ? » : sans reconnaissance par défaut (casting seul), la démo pour les tests de la couche. */
    override var faces: app.laststream.core.repo.FaceRepository = app.laststream.core.repo.NoFaceRepository
    override val tv = demo.tv
    override val streaming = demo.streaming
    override val sourceList = app.laststream.core.demo.DemoSourceList(listOf(movie, series))
    override val downloads = app.laststream.core.demo.DemoDownloads(listOf(movie, series) + similar)

    override val catalog = object : CatalogRepository {
        override suspend fun home() = emptyList<HomeRow>()
        override suspend fun movies() = emptyList<HomeRow>()
        override suspend fun series() = emptyList<HomeRow>()
        override suspend fun search(query: String) = emptyList<TitleSummary>()
        override suspend fun trending() = similar
        override suspend fun detail(type: MediaType, id: String): TitleDetail = if (type == MediaType.Movie) TitleDetail(
            movie, genres = listOf("Aventure", "Fantastique"), runtimeMin = 118, certification = "-12", cast = cast,
            similar = similar, trailerYoutubeKey = "abc", directors = listOf("Claire Morvan"), status = "Released", releaseDate = "2025-03-14",
        ) else TitleDetail(
            series, genres = listOf("Drame", "Sci-Fi & Fantastique"), runtimeMin = 48, certification = "-12", cast = cast,
            similar = similar, seasons = (1..3).map { Season(it, "Saison $it", 8) }, directors = listOf("Erwan Le Bihan"),
            status = "Returning Series", releaseDate = "2024-04-03", inMyList = true,
        )
        override suspend fun episodes(seriesId: String, season: Int): List<Episode> {
            val names = listOf("Le naufrage", "Marée basse", "Les lettres de Rozenn", "La chapelle", "Brume", "Le registre", "Ce que savait Gwen", "Grande marée")
            val stills = listOf("fonds/2001.webp", "fonds/2005.webp", null, "fonds/2003.webp", "fonds/2002.webp", null, "fonds/1002.webp", null)
            return names.mapIndexed { i, n ->
                Episode(
                    season, i + 1, n, overview = "Le port retient son souffle : chaque famille cache une part de la nuit du naufrage.",
                    stillUrl = stills[i]?.let(::img), runtimeMin = 48, airDate = "2024-04-${(3 + 7 * i).toString().padStart(2, '0')}",
                    watched = season == 1 && i < 2, progress = if (season == 1 && i == 2) 0.35f else null,
                    positionSec = if (season == 1 && i == 2) 1010.0 else null,
                )
            }
        }
    }

    override val library = object : LibraryRepository {
        private val list = MutableStateFlow(listOf(series))
        override val myList: StateFlow<List<TitleSummary>> = list
        override val continueWatching: StateFlow<List<TitleSummary>> = continueList
        override suspend fun refresh() {}
        override suspend fun setInMyList(title: TitleSummary, inList: Boolean) {
            list.value = if (inList) list.value + title else list.value.filter { it.id != title.id }
        }
        override suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double) {
            saved += Triple(request, positionSec, durationSec)
        }
        override suspend fun resumePosition(type: MediaType, id: String, season: Int?, episode: Int?): Double? = null
    }

    /** Progressions enregistrées (tests). */
    val saved = mutableListOf<Triple<PlayRequest, Double, Double>>()

    var streams: List<StreamSource> = listOf(
        StreamSource("s1", "Gardiens.du.phare.2025.1080p.WEB", "https://example.invalid/a.mkv", "Torrentio", "1080p", 2_400_000_000, "fr", score = 0.9),
        StreamSource("s2", "Gardiens.du.phare.2025.2160p.HDR", "https://example.invalid/b.mkv", "Real-Debrid", "2160p", 14_800_000_000, "fr", score = 0.95),
        StreamSource("s3", "Gardiens.du.phare.2025.720p", "https://example.invalid/c.mkv", "Serveur maison", "720p", 900_000_000, "en", score = 0.4),
    )

    override val watched: WatchedRepository = DemoWatchedRepository()
    override val follows: FollowRepository = DemoFollowRepository()

    override val sources = object : SourceRepository {
        override suspend fun streams(request: PlayRequest) = streams
    }
}

/** Navigateur factice : retient les routes demandées. */
class FakeNavigator(override var current: Route = Route.Home) : Navigator {
    val history = mutableListOf<Route>()
    override fun go(route: Route) { history += route; current = route }
    override fun replace(route: Route) { current = route }
    override fun back(): Boolean { history += Route.Home; return true }
}

/** Faux moteur de lecture : état réglable, enregistre les appels. */
class FakePlayerEngine(initial: PlayerState = PlayerState(), override val capabilities: PlayerCapabilities = PlayerCapabilities()) : PlayerEngine {
    val mutableState = MutableStateFlow(initial)
    override val state: StateFlow<PlayerState> = mutableState
    val mutableEvents = MutableSharedFlow<PlayerEvent>(extraBufferCapacity = 8)
    override val events: SharedFlow<PlayerEvent> = mutableEvents
    val loads = mutableListOf<Pair<String, LoadOptions>>()
    /** État appliqué au chargement (par défaut : lecture commencée). */
    var onLoad: (PlayerState) -> PlayerState = { it.copy(started = true, paused = false, durationSec = 7080.0, positionSec = it.positionSec) }
    var released = false
    /** Image rendue par [captureFrame] (« Qui est à l'écran ? »). */
    var frame: app.laststream.player.VideoFrame? = null

    override suspend fun captureFrame(maxWidth: Int): app.laststream.player.VideoFrame? = frame

    override fun load(url: String, options: LoadOptions) {
        loads += url to options
        mutableState.value = onLoad(mutableState.value.copy(positionSec = options.startSec))
    }
    override fun setPaused(paused: Boolean) { mutableState.value = mutableState.value.copy(paused = paused) }
    override fun seek(sec: Double) { mutableState.value = mutableState.value.copy(positionSec = sec) }
    override fun setVolume(volume: Int) { mutableState.value = mutableState.value.copy(volume = volume) }
    override fun setMuted(muted: Boolean) { mutableState.value = mutableState.value.copy(muted = muted) }
    override fun setSpeed(speed: Double) { mutableState.value = mutableState.value.copy(speed = speed) }
    override fun selectTrack(kind: TrackKind, id: Int?) {
        mutableState.value = mutableState.value.copy(tracks = mutableState.value.tracks.map { if (it.kind == kind) it.copy(selected = it.id == id) else it })
    }
    override fun addExternalSubtitle(url: String, title: String?, language: String?) {}
    override fun stop() {}
    override fun release() { released = true }

    companion object {
        val TRACKS = listOf(
            Track(1, TrackKind.Audio, "VFF 5.1", "fr", "eac3", selected = true),
            Track(2, TrackKind.Audio, null, "en", "eac3"),
            Track(3, TrackKind.Subtitle, null, "fr", "subrip", forced = true),
            Track(4, TrackKind.Subtitle, "SDH", "en", "subrip"),
        )
    }
}
