package app.laststream.core

import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.api.defaultHttpEngine
import app.laststream.core.api.systemNowMillis
import app.laststream.core.data.ProfileState
import app.laststream.core.data.RealAuthRepository
import app.laststream.core.data.RealCatalogRepository
import app.laststream.core.data.RealFollowRepository
import app.laststream.core.data.RealLibraryRepository
import app.laststream.core.data.RealPersonSource
import app.laststream.core.data.RealSkipRepository
import app.laststream.core.data.RealSourceRepository
import app.laststream.core.data.RealWatchedRepository
import app.laststream.core.data.TmdbClient
import app.laststream.core.data.rethrowCancellation
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.People
import app.laststream.core.repo.Settings
import app.laststream.core.repo.SkipRepository
import app.laststream.core.repo.WatchedRepository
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
) : AppGraph {
    private val session = SessionStore(settings, clock)
    val api = ApiClient(engine, base, session, clock)
    private val profileState = ProfileState(settings)
    private val tmdb = TmdbClient(api, profileState)

    override val library = RealLibraryRepository(api, profileState, tmdb)
    override val watched: WatchedRepository = RealWatchedRepository(api) { profileState.profile?.id }
    override val follows: FollowRepository = RealFollowRepository(api, profileState)
    override val skips: SkipRepository = RealSkipRepository(api)

    /** Fiches personnes (TMDB) ; hors d'[AppGraph] : l'écran Personne le lit sur le graphe réel, la démo a la sienne. */
    val people: People = RealPersonSource(api, profileState)
    override val catalog = RealCatalogRepository(api, tmdb, profileState, library, clock)
    override val sources = RealSourceRepository(api, tmdb, catalog)
    override val auth = RealAuthRepository(api, session, profileState, deviceName, clock) {
        // Profil ouvert : sa bibliothèque et « Reprendre » sont relus (une panne réseau n'empêche pas d'entrer).
        runCatching { library.refresh() }.rethrowCancellation()
    }
}

/** Nom de l'appareil montré au téléphone qui valide la connexion par QR code. */
expect fun platformDeviceName(): String
