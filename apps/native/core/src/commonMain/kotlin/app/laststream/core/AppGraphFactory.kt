package app.laststream.core

import app.laststream.core.api.API_BASE
import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.str
import app.laststream.core.api.KtorSocketConnector
import app.laststream.core.api.SocketConnector
import app.laststream.core.api.SessionStore
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.remotePair
import app.laststream.core.api.systemNowMillis
import app.laststream.core.data.AccountAddons
import app.laststream.core.data.DownloadStore
import app.laststream.core.data.DownloadTransfer
import app.laststream.core.data.FaceRuntime
import app.laststream.core.data.HomeVisibility
import app.laststream.core.data.MediaServerClient
import app.laststream.core.data.MediaServerStore
import app.laststream.core.data.MemoryDownloadStore
import app.laststream.core.data.PhoneBrowse
import app.laststream.core.data.ProfileState
import app.laststream.core.data.RealPhoneRemote
import app.laststream.core.data.ScreenPair
import app.laststream.core.data.RealAccountRepository
import app.laststream.core.data.RealAppUpdates
import app.laststream.core.data.UpdateHost
import app.laststream.core.data.RealDownloadsRepository
import app.laststream.core.data.RealSourceListRepository
import app.laststream.core.data.SourceListReads
import app.laststream.core.data.platformDownloadStore
import app.laststream.core.data.platformFaceRuntime
import app.laststream.core.data.RealAuthRepository
import app.laststream.core.data.RealConnectionsRepository
import app.laststream.core.data.RealCatalogRepository
import app.laststream.core.data.RealFaceRepository
import app.laststream.core.data.RealSensitiveScenes
import app.laststream.core.data.RealFollowRepository
import app.laststream.core.data.RealForumRepository
import app.laststream.core.data.RealLibraryRepository
import app.laststream.core.data.RealRatingsSource
import app.laststream.core.data.RealWatchedRepository
import app.laststream.core.data.RealMigrationRepository
import app.laststream.core.data.RealPlaybackRepository
import app.laststream.core.data.RealPartyRepository
import app.laststream.core.data.RealSocialRepository
import app.laststream.core.data.RealSourceRepository
import app.laststream.core.data.RealTonightRepository
import app.laststream.core.data.RealDiscoveryRepository
import app.laststream.core.data.RealStreamingRepository
import app.laststream.core.data.RealTvRepository
import app.laststream.core.data.SocialHttp
import app.laststream.core.data.TmdbClient
import app.laststream.core.data.YouTubeTrailerResolver
import app.laststream.core.data.homeFilter
import app.laststream.core.data.rethrowCancellation
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AppUpdates
import app.laststream.core.repo.NoAppUpdates
import app.laststream.core.repo.FaceRepository
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.NoFaceRepository
import app.laststream.core.repo.NoSensitiveScenes
import app.laststream.core.repo.SensitiveScenes
import app.laststream.core.repo.ForumRepository
import app.laststream.core.repo.MigrationRepository
import app.laststream.core.repo.PhoneRemote
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TrailerStreamResolver
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.repo.Settings
import app.laststream.core.settings.createPlatformSettings
import io.ktor.client.engine.HttpClientEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * Graphe réel branché sur l'API de prod. `platformContext` : le `Context` Android, ou null sur bureau.
 * Au démarrage, appeler `auth.restore()` ; `DemoGraph` reste disponible pour le mode démo.
 */
fun createAppGraph(platformContext: Any?, platform: Platform = Platform.Desktop, updateHost: UpdateHost? = null): AppGraph =
    RealAppGraph(defaultHttpEngine(), createPlatformSettings(platformContext), API_BASE, platformDeviceName(), downloadStore = platformDownloadStore(platformContext), platform = platform, faceRuntime = platformFaceRuntime(platformContext), updateHost = updateHost)

/** Assemblage des dépôts sur un moteur HTTP et des paramètres donnés (les tests passent un `MockEngine`). */
class RealAppGraph(
    engine: HttpClientEngine,
    override val settings: Settings,
    base: String = API_BASE,
    deviceName: String = "Laststream",
    clock: () -> Long = ::systemNowMillis,
    sockets: SocketConnector = KtorSocketConnector(engine),
    downloadStore: DownloadStore = MemoryDownloadStore(),
    /** Portée des transferts en arrière-plan (les tests passent la leur). */
    backgroundScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    platform: Platform = Platform.Desktop,
    /** Moteur de « Qui est à l'écran ? » (null : pas de reconnaissance, casting seul). */
    faceRuntime: FaceRuntime? = null,
    /** Installeur de la plateforme (null : pas de mise à jour intégrée). */
    updateHost: UpdateHost? = null,
) : AppGraph {
    private val session = SessionStore(settings, clock)
    private val budget = PlaybackBudget.forDevice(platform)
    val api = ApiClient(engine, base, session, responses = budget.responses, requests = budget.requests, clock = clock)
    private val profileState = ProfileState(settings)
    private val tmdb = TmdbClient(api, profileState)

    override val library = RealLibraryRepository(api, profileState, tmdb)
    override val watched: WatchedRepository = RealWatchedRepository(api) { profileState.profile?.id }
    override val migration: MigrationRepository = RealMigrationRepository(api, profileState, tmdb, library, watched)
    override val follows: FollowRepository = RealFollowRepository(api, profileState)
    override val ratings: RatingsSource = RealRatingsSource(api)
    override val catalog = RealCatalogRepository(api, tmdb, profileState, library, clock) {
        HomeVisibility(settings, watched, { profileState.profile?.id }) { sourceList.homeFilter() }.current()
    }
    override val sources = RealSourceRepository(api, tmdb, catalog)
    override val playback = RealPlaybackRepository(api, tmdb)
    override val trailers: TrailerStreamResolver = YouTubeTrailerResolver(engine, clock)
    override val tonight = RealTonightRepository(api, tmdb, profileState, settings) { kotlin.random.Random.nextInt(it) }
    override val discovery = RealDiscoveryRepository(api, tmdb, profileState, clock)
    override val tv = RealTvRepository(api, tmdb, profileState, clock)
    override val streaming = RealStreamingRepository(api, profileState, settings)
    private val socialHttp = SocialHttp(api, profileState)
    override val social = RealSocialRepository(socialHttp)
    override val party = RealPartyRepository(socialHttp, sockets, clock)
    override val forum: ForumRepository = RealForumRepository(api, profileState)
    private val mediaStore = MediaServerStore(settings)
    private val mediaClient = MediaServerClient(api) { mediaStore.deviceId() }
    override val sourceList = RealSourceListRepository(
        mediaStore,
        AccountAddons(api, session) { profileState.profile?.takeIf { it.isMain }?.id },
        mediaClient,
        SourceListReads(api, mediaClient, mediaStore) { imdb, type -> tmdb.findTmdbId(imdb, type) },
        clock,
    )
    override val downloads = RealDownloadsRepository(
        settings, downloadStore, DownloadTransfer(api, downloadStore),
        resolve = RealDownloadsRepository.resolverOf(sources, sourceList),
        scope = backgroundScope,
        clock = clock,
    )
    override val auth = RealAuthRepository(api, session, profileState, deviceName, clock) {
        // Profil ouvert : sa bibliothèque et « Reprendre » sont relus (une panne réseau n'empêche pas d'entrer).
        runCatching { library.refresh() }.rethrowCancellation()
    }
    override val faces: FaceRepository = faceRuntime?.let { rt ->
        RealFaceRepository(
            api, rt, { path -> runCatching { tmdb.get(path) }.rethrowCancellation().getOrNull() },
            settings = settings,
            tmdbEn = { path -> runCatching { tmdb.get(path, mapOf("language" to "en-US")) }.rethrowCancellation().getOrNull() },
            now = clock,
        )
    } ?: NoFaceRepository
    override val sensitive: SensitiveScenes = faceRuntime?.let { RealSensitiveScenes(api, it) } ?: NoSensitiveScenes
    override val accounts = RealAccountRepository(api, auth)
    override val updates: AppUpdates = updateHost?.let { RealAppUpdates(api, it) } ?: NoAppUpdates
    override val connections = RealConnectionsRepository(api, auth, clock)
    private val remoteScope = CoroutineScope(backgroundScope.coroutineContext + Dispatchers.Default.limitedParallelism(1))
    override val phoneRemote: PhoneRemote = RealPhoneRemote(base, settings, sockets, remoteScope, clock, PhoneBrowse(catalog)) {
        val pair = api.remotePair()
        ScreenPair(pair.str("id") ?: throw ApiException(ApiException.INVALID_RESPONSE), pair.str("token") ?: throw ApiException(ApiException.INVALID_RESPONSE))
    }
}

/** Nom de l'appareil montré au téléphone qui valide la connexion par QR code. */
expect fun platformDeviceName(): String
