package app.laststream.core

import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.systemNowMillis
import app.laststream.core.data.AccountAddons
import app.laststream.core.data.DownloadStore
import app.laststream.core.data.DownloadTransfer
import app.laststream.core.data.MediaServerClient
import app.laststream.core.data.MediaServerStore
import app.laststream.core.data.MemoryDownloadStore
import app.laststream.core.data.ProfileState
import app.laststream.core.data.RealDownloadsRepository
import app.laststream.core.data.RealSourceListRepository
import app.laststream.core.data.SourceListReads
import app.laststream.core.data.platformDownloadStore
import app.laststream.core.data.RealAuthRepository
import app.laststream.core.data.RealCatalogRepository
import app.laststream.core.data.RealLibraryRepository
import app.laststream.core.data.RealSourceRepository
import app.laststream.core.data.TmdbClient
import app.laststream.core.data.rethrowCancellation
import app.laststream.core.repo.AppGraph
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
fun createAppGraph(platformContext: Any?): AppGraph =
    RealAppGraph(defaultHttpEngine(), createPlatformSettings(platformContext), API_BASE, platformDeviceName(), downloadStore = platformDownloadStore(platformContext))

/** Assemblage des dépôts sur un moteur HTTP et des paramètres donnés (les tests passent un `MockEngine`). */
class RealAppGraph(
    engine: HttpClientEngine,
    override val settings: Settings,
    base: String = API_BASE,
    deviceName: String = "Laststream",
    clock: () -> Long = ::systemNowMillis,
    downloadStore: DownloadStore = MemoryDownloadStore(),
    /** Portée des transferts en arrière-plan (les tests passent la leur). */
    backgroundScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
) : AppGraph {
    private val session = SessionStore(settings, clock)
    val api = ApiClient(engine, base, session, clock)
    private val profileState = ProfileState(settings)
    private val tmdb = TmdbClient(api, profileState)

    override val library = RealLibraryRepository(api, profileState, tmdb)
    override val catalog = RealCatalogRepository(api, tmdb, profileState, library, clock)
    override val sources = RealSourceRepository(api, tmdb, catalog)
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
}

/** Nom de l'appareil montré au téléphone qui valide la connexion par QR code. */
expect fun platformDeviceName(): String
