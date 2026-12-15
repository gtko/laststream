package app.laststream.core

import app.laststream.core.api.ApiClient
import app.laststream.core.api.KtorSocketConnector
import app.laststream.core.api.SocketConnector
import app.laststream.core.api.SessionStore
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.systemNowMillis
import app.laststream.core.data.ProfileState
import app.laststream.core.data.RealAccountRepository
import app.laststream.core.data.RealAuthRepository
import app.laststream.core.data.RealConnectionsRepository
import app.laststream.core.data.RealCatalogRepository
import app.laststream.core.data.RealLibraryRepository
import app.laststream.core.data.RealPlaybackRepository
import app.laststream.core.data.RealSourceRepository
import app.laststream.core.data.RealTonightRepository
import app.laststream.core.data.RealDiscoveryRepository
import app.laststream.core.data.RealStreamingRepository
import app.laststream.core.data.RealTvRepository
import app.laststream.core.data.RealPartyRepository
import app.laststream.core.data.RealSocialRepository
import app.laststream.core.data.RealSourceRepository
import app.laststream.core.data.SocialHttp
import app.laststream.core.data.TmdbClient
import app.laststream.core.data.rethrowCancellation
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.Settings
import app.laststream.core.settings.createPlatformSettings
import io.ktor.client.engine.HttpClientEngine

/**
 * Graphe réel branché sur l'API de prod. `platformContext` : le `Context` Android, ou null sur bureau.
 * Au démarrage, appeler `auth.restore()` ; `DemoGraph` reste disponible pour le mode démo.
 */
fun createAppGraph(platformContext: Any?): AppGraph =
    RealAppGraph(defaultHttpEngine(), createPlatformSettings(platformContext), API_BASE, platformDeviceName())

/** Assemblage des dépôts sur un moteur HTTP et des paramètres donnés (les tests passent un `MockEngine`). */
class RealAppGraph(
    engine: HttpClientEngine,
    override val settings: Settings,
    base: String = API_BASE,
    deviceName: String = "Laststream",
    clock: () -> Long = ::systemNowMillis,
    sockets: SocketConnector = KtorSocketConnector(engine),
) : AppGraph {
    private val session = SessionStore(settings, clock)
    val api = ApiClient(engine, base, session, clock)
    private val profileState = ProfileState(settings)
    private val tmdb = TmdbClient(api, profileState)

    override val library = RealLibraryRepository(api, profileState, tmdb)
    override val catalog = RealCatalogRepository(api, tmdb, profileState, library, clock)
    override val sources = RealSourceRepository(api, tmdb, catalog)
    override val playback = RealPlaybackRepository(api, tmdb)
    override val tonight = RealTonightRepository(api, tmdb, profileState, settings) { kotlin.random.Random.nextInt(it) }
    override val discovery = RealDiscoveryRepository(api, tmdb, profileState, clock)
    override val tv = RealTvRepository(api, tmdb, profileState, clock)
    override val streaming = RealStreamingRepository(api, profileState, settings)
    private val socialHttp = SocialHttp(api, profileState)
    override val social = RealSocialRepository(socialHttp)
    override val party = RealPartyRepository(socialHttp, sockets, clock)
    override val auth = RealAuthRepository(api, session, profileState, deviceName, clock) {
        // Profil ouvert : sa bibliothèque et « Reprendre » sont relus (une panne réseau n'empêche pas d'entrer).
        runCatching { library.refresh() }.rethrowCancellation()
    }
    override val accounts = RealAccountRepository(api, auth)
    override val connections = RealConnectionsRepository(api, auth, clock)
}

/** Nom de l'appareil montré au téléphone qui valide la connexion par QR code. */
expect fun platformDeviceName(): String
