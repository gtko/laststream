package app.laststream.ui.shell

import app.laststream.core.demo.DemoAccountRepository
import app.laststream.core.demo.DemoConnectionsRepository
import app.laststream.core.model.Account
import app.laststream.core.model.DeviceLogin
import app.laststream.core.model.Episode
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.Profile
import app.laststream.core.model.RowStyle
import app.laststream.core.model.Season
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AccountRepository
import app.laststream.core.demo.DemoStreamingRepository
import app.laststream.core.demo.DemoTvRepository
import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.repo.AuthRepository
import app.laststream.core.repo.AuthState
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.ConnectionsRepository
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.Settings
import app.laststream.core.repo.SourceRepository
import app.laststream.core.repo.StreamingRepository
import app.laststream.core.repo.TvRepository
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File

/**
 * Graphe des captures d'écran : le catalogue factice des captures du web (apps/site/guides-capture/mock-catalog.mjs,
 * mêmes titres, notes, genres) avec ses affiches et fonds en fichiers locaux (`file://`), pour comparer les écrans natifs
 * aux références apps/web/tests/visual/. Sans les images, les cartes montrent leur repli typographique.
 */
class CaptureGraph(private val art: File?, initial: Initial = Initial.Profile) : AppGraph {
    enum class Initial { SignedOut, Picker, Profile }

    private fun file(dir: String, id: Int): String? = art?.resolve("$dir/$id.webp")?.takeIf { it.isFile }?.toURI()?.toString()

    private data class Mock(val id: Int, val title: String, val genres: List<String>, val cert: String, val year: Int, val runtime: Int, val vote: Double, val overview: String, val series: Boolean = false)

    private val mocks = listOf(
        Mock(1001, "Les Gardiens du phare", listOf("Aventure", "Fantastique"), "12", 2025, 118, 7.6, "Sur une île battue par les tempêtes, deux gardiens découvrent que le phare veille sur bien plus qu’une côte."),
        Mock(2001, "La Côte des Murmures", listOf("Drame", "Sci-Fi & Fantastique"), "12", 2024, 48, 8.1, "Dans un port breton, une enquête sur un naufrage réveille les secrets de quatre familles.", series = true),
        Mock(1002, "Nuit polaire", listOf("Thriller", "Crime"), "16", 2024, 104, 7.1, "Isolée dans une station arctique, une enquêtrice doit découvrir qui a éteint les lumières."),
        Mock(2002, "Station Orion", listOf("Sci-Fi & Fantastique"), "12", 2025, 52, 7.9, "Les équipiers d’une station spatiale découvrent un signal venu de l’intérieur de leur propre base.", series = true),
        Mock(1003, "Le Dernier Cartographe", listOf("Fantastique", "Aventure"), "16", 2025, 131, 7.9, "Un cartographe part dessiner une terre qui disparaît chaque nuit sur ses propres cartes."),
        Mock(1004, "Rivages de cendre", listOf("Horreur", "Mystère"), "18", 2025, 96, 6.9, "Dans un village côtier, les habitants refusent de quitter la plage après la tombée de la nuit."),
        Mock(1005, "L’Écho du désert", listOf("Western", "Drame"), "16", 2024, 122, 7.3, "Vingt ans après une fusillade, un fils retrouve la trace de l’homme qui a tué son père."),
        Mock(2003, "Le Visionnaire", listOf("Action & Aventure"), "16", 2023, 55, 8.3, "Un peintre qui voit l’avenir tente de changer le destin d’un royaume en guerre.", series = true),
        Mock(1006, "Le Chant des marées", listOf("Drame", "Romance"), "12", 2025, 109, 7.0, "Une chanteuse de port et un pêcheur taciturne se retrouvent à bord du même navire pour une dernière saison."),
        Mock(1007, "Horizon vert", listOf("Science-Fiction", "Aventure"), "12", 2025, 112, 7.4, "Sur une planète lointaine, une colonie tente de faire pousser une forêt sous un ciel couleur d’ambre."),
        Mock(2005, "Ruelles de Lyon", listOf("Crime", "Drame"), "16", 2024, 50, 7.7, "Une avocate et un ancien policier reprennent une affaire classée dans les traboules.", series = true),
        Mock(1008, "Les Clés de Sélène", listOf("Fantastique", "Familial"), "16", 2024, 99, 7.2, "Trois enfants trouvent un trousseau capable d’ouvrir les portes entre les mondes."),
        Mock(1009, "Petit Renard et la forêt", listOf("Animation", "Familial"), "U", 2024, 82, 7.8, "Petit Renard quitte son terrier pour ramener une graine magique avant le premier hiver."),
        Mock(1010, "Kiko et le dragon de papier", listOf("Animation", "Aventure"), "U", 2025, 90, 8.0, "Kiko plie un dragon de papier qui prend vie et l’emmène à travers les nuages."),
    )

    private fun summary(m: Mock) = TitleSummary(
        id = m.id.toString(),
        type = if (m.series) MediaType.Series else MediaType.Movie,
        title = m.title,
        year = m.year,
        posterUrl = file("titres", m.id),
        backdropUrl = file("fonds", m.id),
        overview = m.overview,
        rating = m.vote,
    )

    private val titles = mocks.map(::summary)
    override val migration = app.laststream.core.demo.DemoGraph(simulate = false).migration
    override val sourceList = app.laststream.core.demo.DemoSourceList(titles)
    override val downloads = app.laststream.core.demo.DemoDownloads(titles)
    private val movies = titles.filter { it.type == MediaType.Movie }
    private val shows = titles.filter { it.type == MediaType.Series }
    private val heroes = titles.filter { it.backdropUrl != null }.take(8).ifEmpty { titles.take(8) }

    private val main = Profile("p1", "Alex", color = "#FF5A36", isMain = true)
    private val account = Account("capture", "alex", listOf(main, Profile("p2", "Camille", color = "#2F6F73"), Profile("p3", "Léo", color = "#7C5CFF", kid = true, kidMaxAge = 10), Profile("p4", "Invité", color = "#F5B700", hasPin = true)))

    private val authState = MutableStateFlow(
        when (initial) {
            Initial.SignedOut -> AuthState.SignedOut
            Initial.Picker -> AuthState.SignedIn(account, null)
            Initial.Profile -> AuthState.SignedIn(account, main)
        },
    )
    private val resume = MutableStateFlow(
        listOf(
            titles.first { it.id == "1003" }.copy(progress = 0.35f, resumePositionSec = 2700.0),
            titles.first { it.id == "2002" }.copy(progress = 0.6f, resumeSeason = 1, resumeEpisode = 3, resumePositionSec = 1800.0),
        ),
    )
    private val list = MutableStateFlow(listOf("1002", "2001", "1007", "2003", "1009", "1005").mapNotNull { id -> titles.firstOrNull { it.id == id } })

    private val demoSocial = app.laststream.core.demo.DemoGraph()
    override val social = demoSocial.social
    override val party = demoSocial.party

    override val auth = object : AuthRepository {
        override val state: StateFlow<AuthState> = this@CaptureGraph.authState
        override suspend fun restore() {}
        override suspend fun signIn(email: String, password: String) = Result.success(Unit).also { authState.value = AuthState.SignedIn(account, null) }
        override suspend fun startDeviceLogin() = Result.success(DeviceLogin("K7PM-4QXT", "https://app.laststream.app/#/appareil/K7PM4QXT", 600))
        override suspend fun awaitDeviceLogin(code: String): Result<Boolean> = awaitCancellation()
        override suspend fun selectProfile(profileId: String) {
            authState.value = AuthState.SignedIn(account, account.profiles.first { it.id == profileId })
        }
        override suspend fun signOut() { authState.value = AuthState.SignedOut }
        override suspend fun leaveProfile() { authState.value = AuthState.SignedIn(account, null) }
    }

    override val catalog = object : CatalogRepository {
        override suspend fun home() = listOf(
            HomeRow("hero", "À la une", heroes, RowStyle.Hero),
            HomeRow("trending-day", "Tendances aujourd’hui", titles),
            HomeRow("top-films", "Top 10 films", movies.take(10), RowStyle.Top10),
            HomeRow("series", "Séries populaires", shows),
        )
        override suspend fun movies() = listOf(
            HomeRow("films", "Films populaires", movies),
            HomeRow("top-films", "Top 10 films", movies.take(10), RowStyle.Top10),
            HomeRow("critics", "Acclamés par la critique", movies.sortedByDescending { it.rating }),
        )
        override suspend fun series() = listOf(
            HomeRow("series", "Séries populaires", shows),
            HomeRow("top-series", "Top 10 séries de la semaine", shows, RowStyle.Top10),
        )
        override suspend fun search(query: String) = titles.filter { it.title.contains(query, ignoreCase = true) }
        override suspend fun trending() = titles
        override suspend fun detail(type: MediaType, id: String): TitleDetail {
            val m = mocks.first { it.id.toString() == id }
            return TitleDetail(
                summary(m), genres = m.genres, runtimeMin = m.runtime, certification = m.cert,
                seasons = if (m.series) listOf(Season(1, "Saison 1", 8)) else emptyList(),
                similar = titles.filter { it.id != id }.take(8),
            )
        }
        override suspend fun episodes(seriesId: String, season: Int) = (1..8).map { Episode(season, it, "Épisode $it", runtimeMin = 50) }
    }

    override val library = object : LibraryRepository {
        override val myList: StateFlow<List<TitleSummary>> = list
        override val continueWatching: StateFlow<List<TitleSummary>> = resume
        override suspend fun refresh() {}
        override suspend fun setInMyList(title: TitleSummary, inList: Boolean) {
            list.value = if (inList) (list.value + title).distinctBy { it.id } else list.value.filter { it.id != title.id }
        }
        override suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double) {}
    }

    override val watched: WatchedRepository = DemoWatchedRepository()
    override val follows: FollowRepository = DemoFollowRepository()

    override val sources = object : SourceRepository {
        override suspend fun streams(request: PlayRequest) = emptyList<StreamSource>()
    }

    private var accountNow = account
    override val accounts: AccountRepository = DemoAccountRepository(authState, { accountNow }, { accountNow = it })
    override val connections: ConnectionsRepository = DemoConnectionsRepository()

    private val discoveryDemo = app.laststream.core.demo.DemoGraph()
    override val tonight = discoveryDemo.tonight
    override val discovery = discoveryDemo.discovery

    private val store = HashMap<String, String>()
    override val tv: TvRepository = DemoTvRepository()
    override val streaming: StreamingRepository = DemoStreamingRepository()

    override val settings = object : Settings {
        override fun get(key: String) = store[key]
        override fun set(key: String, value: String?) {
            if (value == null) store.remove(key) else store[key] = value
        }
    }
}
