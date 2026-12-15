package app.laststream.core.repo

import app.laststream.core.model.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Liste vide partagée (implémentation par défaut de `continueWatching`). */
private val NO_TITLES: StateFlow<List<TitleSummary>> = MutableStateFlow(emptyList<TitleSummary>()).asStateFlow()

// Interfaces consommées par :ui. Implémentation réelle (API services/core) : fil « données ».
// Implémentation de démonstration : app.laststream.core.demo.DemoGraph (pour développer l'interface hors ligne).

sealed interface AuthState {
    data object Unknown : AuthState
    data object SignedOut : AuthState
    data class SignedIn(val account: Account, val profile: Profile?) : AuthState
}

interface AuthRepository {
    val state: StateFlow<AuthState>
    suspend fun restore()
    suspend fun signIn(email: String, password: String): Result<Unit>
    suspend fun startDeviceLogin(): Result<DeviceLogin>
    /** Attend la validation du QR depuis le téléphone ; renvoie true une fois connecté. */
    suspend fun awaitDeviceLogin(code: String): Result<Boolean>
    /** Ouvre un profil sans PIN (ou déjà déverrouillé) ; sans effet si le profil exige un PIN : voir `openProfile`. */
    suspend fun selectProfile(profileId: String)
    suspend fun signOut()

    /**
     * Ouvre un profil, avec son code PIN s'il en a un. Échecs : `ApiException` de code `pin_required` (PIN manquant),
     * `invalid_pin`, `rate_limited`, `network`…
     */
    suspend fun openProfile(profileId: String, pin: String? = null): Result<Unit> =
        runCatching { selectProfile(profileId) }

    /** Abandonne une connexion par QR code en cours (écran quitté). */
    suspend fun cancelDeviceLogin(code: String) {}

    /** Revient au choix du profil (« Qui regarde ? ») sans se déconnecter. */
    suspend fun leaveProfile() {}
}

interface CatalogRepository {
    suspend fun home(): List<HomeRow>
    suspend fun movies(): List<HomeRow>
    suspend fun series(): List<HomeRow>
    suspend fun search(query: String): List<TitleSummary>
    suspend fun trending(): List<TitleSummary>
    suspend fun detail(type: MediaType, id: String): TitleDetail
    suspend fun episodes(seriesId: String, season: Int): List<Episode>
}

interface LibraryRepository {
    val myList: StateFlow<List<TitleSummary>>
    /** « Reprendre la lecture » du profil actif (synchronisé avec le compte, comme l'app web). */
    val continueWatching: StateFlow<List<TitleSummary>> get() = NO_TITLES
    suspend fun refresh()
    suspend fun setInMyList(title: TitleSummary, inList: Boolean)
    suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double)
    /** Retire un titre de « Reprendre » (la progression est gardée ; il revient à la prochaine lecture). */
    suspend fun removeFromContinue(title: TitleSummary) {}
    /** Position de reprise (s) d'un film ou d'un épisode, null si jamais commencé ou déjà fini. */
    suspend fun resumePosition(type: MediaType, id: String, season: Int? = null, episode: Int? = null): Double? = null
}

/**
 * Marques « vu » et listes du profil actif : « À voir plus tard », « Ma liste », titres masqués. Identifiants TMDB en
 * texte, comme `TitleSummary.id`. Routes : services/core/src/user/routes.ts (préfixe `/user`, profil `:id`).
 */
interface WatchedRepository {
    /** Titres marqués vus, les plus récents d'abord. GET /profiles/:id/watched. */
    suspend fun watched(): List<WatchedEntry>

    /** Film vu, ou épisode vu si `episode` est donné. GET /profiles/:id/watched/:type/:tmdbId. */
    suspend fun isWatched(type: MediaType, tmdbId: String, episode: EpisodeRef? = null): Boolean

    /** Marque vu (ou non vu) un film, ou un épisode d'une série (`episode` obligatoire pour une série). PUT /profiles/:id/watched. */
    suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef? = null, watched: Boolean)

    /** Marque vus (ou non vus) des épisodes d'une série : un PUT par tranche de 2000 épisodes au plus. */
    suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean)

    /** « À voir plus tard ». GET /profiles/:id/watchlater ; PUT ou DELETE /profiles/:id/watchlater/:type/:itemId. */
    suspend fun watchLater(): List<TitleSummary>
    suspend fun setWatchLater(title: TitleSummary, inList: Boolean)

    /** « Ma liste » (bibliothèque du profil). GET /profiles/:id/library ; PUT ou DELETE /profiles/:id/library/:type/:itemId. */
    suspend fun library(): List<TitleSummary>
    suspend fun setInLibrary(title: TitleSummary, inList: Boolean)

    /** Titres masqués. GET /profiles/:id/hidden ; PUT /profiles/:id/hidden (masquer) ; POST /profiles/:id/hidden/remove (réafficher). */
    suspend fun hidden(): List<TitleSummary>
    suspend fun setHidden(title: TitleSummary, hidden: Boolean)
}

/** Suivis du profil : films, séries et personnes. Routes : GET /profiles/:id/follows ; PUT ou DELETE /profiles/:id/follows/:type/:tmdbId. */
interface FollowRepository {
    suspend fun list(): List<FollowedItem>

    /** Vrai si le profil suit ce film, cette série ou cette personne. */
    suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean

    /** Suit (`following` vrai, `title` requis par le serveur) ou arrête de suivre. */
    suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean)
}

/**
 * Segments à sauter d'un épisode. Route : GET /{config}/lt/skip/:type/:imdbId/:season/:episode (services/core/src/lt/routes.ts).
 * Pour un film, le serveur attend saison 0 et épisode 0 ; `episode` est alors nul.
 */
interface SkipRepository {
    suspend fun segments(type: MediaType, imdbId: String, episode: EpisodeRef? = null): List<SkipSegment>
}

interface SourceRepository {
    suspend fun streams(request: PlayRequest): List<StreamSource>
}

/** Paramètres locaux persistants (clé/valeur), implémentés par plateforme. */
interface Settings {
    fun get(key: String): String?
    fun set(key: String, value: String?)
}

/** Point d'accès unique aux dépôts, injecté à la racine de l'interface. */
interface AppGraph {
    val auth: AuthRepository
    val catalog: CatalogRepository
    val library: LibraryRepository
    val watched: WatchedRepository
    val follows: FollowRepository
    val skips: SkipRepository
    val sources: SourceRepository
    val settings: Settings
}
