package app.laststream.core.demo

import app.laststream.core.model.*
import app.laststream.core.repo.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Données de démonstration (films libres Blender), pour développer et tester l'interface sans compte. [simulate] : les
 * téléchargements avancent tout seuls (désactivé dans les tests).
 */
class DemoGraph(simulate: Boolean = true) : AppGraph {
    private val profile = Profile("p1", "Démo", color = "#7C5CFF", isMain = true)
    private var account = Account("demo", null, listOf(profile, Profile("p2", "Enfants", color = "#FFB020", kid = true)))

    private val titles = listOf(
        TitleSummary("10378", MediaType.Movie, "Big Buck Bunny", 2008, overview = "Un lapin géant se venge de trois rongeurs."),
        TitleSummary("45745", MediaType.Movie, "Sintel", 2010, overview = "Une jeune femme part à la recherche de son dragon."),
        TitleSummary("133701", MediaType.Movie, "Tears of Steel", 2012, overview = "Des scientifiques tentent de sauver le monde des robots."),
        TitleSummary("457", MediaType.Movie, "Elephants Dream", 2006, overview = "Deux personnages dans une machine infinie."),
        TitleSummary("361379", MediaType.Movie, "Cosmos Laundromat", 2015, overview = "Un mouton suicidaire rencontre un vendeur étrange."),
        TitleSummary("demo-s1", MediaType.Series, "Spring Tales", 2019, overview = "Série de démonstration."),
    )

    /** Horloge de la démo (remplaçable dans les tests). */
    @OptIn(kotlin.time.ExperimentalTime::class)
    var demoNow: () -> Long = { kotlin.time.Clock.System.now().toEpochMilliseconds() }

    private val state = MutableStateFlow<AuthState>(AuthState.SignedOut)
    private val list = MutableStateFlow(titles.take(2))
    private val resume = MutableStateFlow(titles.take(2).map { it.copy(progress = 0.4f, resumePositionSec = 240.0) })
    private val store = mutableMapOf<String, String>()

    override val auth = object : AuthRepository {
        override val state: StateFlow<AuthState> = this@DemoGraph.state
        override suspend fun restore() {}
        override suspend fun signIn(email: String, password: String): Result<Unit> {
            this@DemoGraph.state.value = AuthState.SignedIn(account, null); return Result.success(Unit)
        }
        override suspend fun startDeviceLogin() = Result.success(DeviceLogin("DEMO42", "https://app.laststream.app/#/link?c=DEMO42", 600))
        override suspend fun awaitDeviceLogin(code: String): Result<Boolean> { signIn("", ""); return Result.success(true) }
        override suspend fun selectProfile(profileId: String) {
            this@DemoGraph.state.value = AuthState.SignedIn(account, account.profiles.first { it.id == profileId })
        }
        override suspend fun signOut() { this@DemoGraph.state.value = AuthState.SignedOut }
        override suspend fun openProfile(profileId: String, pin: String?): Result<Unit> = runCatching { selectProfile(profileId) }
        override suspend fun leaveProfile() {
            this@DemoGraph.state.value = AuthState.SignedIn(account, null)
        }
    }

    override val catalog = object : CatalogRepository {
        override suspend fun home() = listOf(
            HomeRow("hero", "À la une", titles.take(3), RowStyle.Hero),
            HomeRow("continue", "Reprendre", resume.value, RowStyle.Continue),
            HomeRow("trending", "Tendances", titles),
            HomeRow("top10", "Top 10 en France", titles, RowStyle.Top10),
        )
        override suspend fun movies() = listOf(HomeRow("m", "Films", titles.filter { it.type == MediaType.Movie }))
        override suspend fun series() = listOf(HomeRow("s", "Séries", titles.filter { it.type == MediaType.Series }))
        override suspend fun search(query: String) = titles.filter { it.title.contains(query, ignoreCase = true) }
        override suspend fun trending() = titles
        override suspend fun detail(type: MediaType, id: String): TitleDetail {
            val t = titles.first { it.id == id }
            val movies = titles.filter { it.type == MediaType.Movie }
            val inSaga = t.type == MediaType.Movie
            return TitleDetail(
                t, genres = listOf("Animation"), runtimeMin = 10,
                seasons = if (t.type == MediaType.Series) listOf(Season(1, "Saison 1", 3)) else emptyList(),
                similar = titles.filter { it.id != id }, inMyList = list.value.any { it.id == id },
                originalTitle = t.title,
                collectionId = if (inSaga) "demo-blender" else null,
                collectionName = if (inSaga) "Courts métrages Blender" else null,
                collection = if (inSaga) movies else emptyList(),
                providers = WatchProvidersGroup(
                    link = "https://studio.blender.org/films/",
                    free = listOf(WatchProviderBadge("Blender Studio", "https://studio.blender.org/favicon.ico")),
                ),
            )
        }
        override suspend fun episodes(seriesId: String, season: Int) =
            (1..3).map { Episode(season, it, "Épisode $it", runtimeMin = 10) }
    }

    override val library = object : LibraryRepository {
        override val myList: StateFlow<List<TitleSummary>> = list
        override val continueWatching: StateFlow<List<TitleSummary>> = resume
        override suspend fun refresh() {}
        override suspend fun removeFromContinue(title: TitleSummary) {
            resume.value = resume.value.filter { it.id != title.id }
        }
        override suspend fun resumePosition(type: MediaType, id: String, season: Int?, episode: Int?): Double? =
            resume.value.firstOrNull { it.id == id }?.resumePositionSec
        override suspend fun setInMyList(title: TitleSummary, inList: Boolean) {
            list.value = if (inList) (list.value + title).distinctBy { it.id } else list.value.filter { it.id != title.id }
        }
        override suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double) {}
    }

    override val watched: WatchedRepository = DemoWatchedRepository()
    override val migration: MigrationRepository = DemoMigration(library, watched, titles)
    override val follows: FollowRepository = DemoFollowRepository()
    override val ratings: RatingsSource = DemoRatingsSource()

    override val sources = object : SourceRepository {
        override suspend fun streams(request: PlayRequest) = listOf(
            StreamSource("demo", "Démo 1080p", "https://download.blender.org/peach/bigbuckbunny_movies/big_buck_bunny_1080p_h264.mov", "Films libres", "1080p"),
        )
    }

    override val playback: PlaybackRepository = DemoPlayback

    override val accounts: AccountRepository = DemoAccountRepository(state, { account }, { account = it })
    override val connections: ConnectionsRepository = DemoConnectionsRepository()

    override val tonight = DemoTonight(titles)

    /** Jour de la démo : celui de l'horloge (pages calendrier et frise de la semaine). */
    override val discovery = DemoDiscovery(titles) { app.laststream.core.model.Civil.dateOf(demoNow()) }

    override val tv: TvRepository = DemoTvRepository()
    override val streaming: StreamingRepository = DemoStreamingRepository()

    override val sourceList: SourceListRepository = DemoSourceList(titles)

    override val downloads: DownloadsRepository =
        DemoDownloads(titles, if (simulate) CoroutineScope(SupervisorJob() + Dispatchers.Default) else null)

    override val faces: FaceRepository = DemoFaceRepository()

    override val settings = object : Settings {
        override fun get(key: String) = store[key]
        override fun set(key: String, value: String?) { if (value == null) store.remove(key) else store[key] = value }
    }

    override val social = DemoSocialRepository(titles, ::demoNow)
    override val party = DemoPartyRepository(titles, ::demoNow)
    override val forum: ForumRepository = DemoForum(::demoNow)
}
