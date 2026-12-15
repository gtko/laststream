package app.laststream.core.repo

import app.laststream.core.model.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Aucune donnée du lecteur complet (implémentation par défaut de `AppGraph.playback`). */
private val NO_PLAYBACK: PlaybackRepository = object : PlaybackRepository {}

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
    /** Vide les réponses mémorisées du catalogue, rien d'autre (Réglages › Cet appareil, « Vider le cache »). */
    suspend fun clearCache() {}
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
    val sources: SourceRepository
    val settings: Settings
    /** Repères de saut et sous-titres externes du lecteur (défaut : aucun). */
    val playback: PlaybackRepository get() = NO_PLAYBACK
}

    /** Inscription, profils, réglages synchronisés du profil, avatars (Réglages › Compte). */
    val accounts: AccountRepository
    /** Trakt / Simkl et invitations au foyer. */
    val connections: ConnectionsRepository
}

    /** « Ce soir ? » et « Scènes cultes ». */
    val tonight: TonightRepository
    /** Découvrir, collections, personnalités, services, statistiques, calendrier, accueil éditorialisé. */
    val discovery: DiscoveryRepository
}

/**
 * « Ce soir ? » / « Choisir pour moi » (web : data/pick.ts, ui/pickTonight.ts) et « Scènes cultes » (data/scenes.ts) :
 * piles de titres d'une humeur, séances partagées du foyer, résolution des scènes du jour.
 */
interface TonightRepository {
    /** Pile d'une sélection (déjà effective : durée choisie ou déduite de l'heure), vus et titres sans affiche retirés. */
    suspend fun deck(filters: PickFilters, today: CivilDate): List<PickTitle>
    /** Durée et genres du titre proposé (vide si la fiche ne répond pas). */
    suspend fun detail(title: TitleSummary): PickDetail
    /** Séance « à plusieurs » en cours dans le foyer, null s'il n'y en a pas (ou en mode local). */
    suspend fun session(): PickSession?
    suspend fun startSession(filters: PickFilters, deck: List<PickTitle>): Result<PickSession>
    suspend fun joinSession(id: String): Result<PickSession>
    suspend fun voteSession(id: String, votes: Map<String, Int>): Result<PickSession>
    suspend fun endSession(id: String): Result<Unit>
    /** Titres de la pile d'une séance (cartes du serveur rendues en titres, images comprises). */
    fun sessionTitles(session: PickSession): List<PickTitle>
    /** Film TMDB d'une scène (identifiant IMDb, sinon titre original et année), null si introuvable. */
    suspend fun sceneFilm(def: SceneDef): SceneFilm?
    /** Moment de la réplique dans le film (secondes), retrouvé dans les sous-titres par le serveur, null sinon. */
    suspend fun sceneMoment(film: SceneFilm): Double?
    /** Scènes vues sur cet appareil (identifiant → instant). */
    fun seenScenes(): Map<String, Long>
    fun markSceneSeen(id: String, at: Long)
}

/** Pages de découverte (web : discover.ts, collections.ts, person.ts, services.ts, stats.ts, retro.ts, taste.ts, calendar.ts, homeEditorial.ts). */
interface DiscoveryRepository {
    suspend fun discover(query: DiscoverQuery, page: Int = 1): List<TitleSummary>
    /** Titres d'un dossier de collection (sources alternées), page par page. */
    suspend fun folderTitles(folder: CollectionFolder, page: Int = 1): List<TitleSummary>
    suspend fun services(): List<StreamingService>
    suspend fun serviceRows(slug: String, media: MediaType): List<HomeRow>
    suspend fun person(id: String): PersonPage
    /** Historique « vu » du profil (statistiques, carte du goût). */
    suspend fun watchedTitles(): List<WatchedTitle>
    suspend fun titleMeta(type: MediaType, id: String): TitleMeta?
    /** Lectures de l'année (rétrospective). */
    suspend fun yearPlays(year: Int): List<YearPlay>
    suspend fun ratings(): List<TitleRating>
    /** Sorties des titres et personnes suivis entre [from] et [to] inclus. */
    suspend fun calendar(from: CivilDate, to: CivilDate): List<CalEvent>
    /** « La sélection de la semaine » écrite par l'IA. */
    suspend fun editorial(): List<EditorialRow>
    /** « Sorties de la semaine » du lundi au dimanche de [today]. */
    suspend fun weekReleases(today: CivilDate): List<WeekRelease>
}

    /** Espace TV (chaînes gratuites, guide, émissions, replay). */
    val tv: TvRepository
    /** Espace Streaming (chaînes YouTube et Twitch suivies). */
    val streaming: StreamingRepository
}

    /** Amis, présence, messages, soirées (SocialRepositories.kt). */
    val social: SocialRepository
    /** Watch parties : salons et séances temps réel. */
    val party: PartyRepository
}

    /** Page Sources unifiée : médiathèque de l'appareil et extensions du compte. */
    val sourceList: SourceListRepository
    /** Téléchargements hors ligne. */
    val downloads: DownloadsRepository
}
