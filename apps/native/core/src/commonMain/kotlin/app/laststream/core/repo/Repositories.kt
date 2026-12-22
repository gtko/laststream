package app.laststream.core.repo

import app.laststream.core.model.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Aucune donnée du lecteur complet (implémentation par défaut de `AppGraph.playback`). */
private val NO_PLAYBACK: PlaybackRepository = object : PlaybackRepository {}

/** Aucune note (implémentation par défaut de `AppGraph.ratings`). */
private val NO_RATINGS: RatingsSource = object : RatingsSource {
    override suspend fun ratings(type: MediaType, id: String): TitleRatings? = null
}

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

/**
 * Marques « vu », « À voir plus tard » et titres masqués du profil actif (« Ma liste » : [LibraryRepository]). Identifiants
 * TMDB en texte, comme `TitleSummary.id`. Routes : services/core/src/user/routes.ts (préfixe `/user`, profil `:id`).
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
    /** Marques « vu », « À voir plus tard », titres masqués (bibliothèque, fiche). */
    val watched: WatchedRepository
    /** Suivis de films, séries et personnes (fiche, page personne). */
    val follows: FollowRepository
    /** Notes MDBList de la fiche (défaut : aucune). */
    val ratings: RatingsSource get() = NO_RATINGS
    val sources: SourceRepository
    val settings: Settings
    /** Repères de saut et sous-titres externes du lecteur (défaut : aucun). */
    val playback: PlaybackRepository get() = NO_PLAYBACK
    /** Inscription, profils, réglages synchronisés du profil, avatars (Réglages › Compte). */
    val accounts: AccountRepository
    /** Trakt / Simkl et invitations au foyer. */
    val connections: ConnectionsRepository
    /** « Ce soir ? » et « Scènes cultes ». */
    val tonight: TonightRepository
    /** Découvrir, collections, personnalités, services, statistiques, calendrier, accueil éditorialisé. */
    val discovery: DiscoveryRepository
    /** Espace TV (chaînes gratuites, guide, émissions, replay). */
    val tv: TvRepository
    /** Espace Streaming (chaînes YouTube et Twitch suivies). */
    val streaming: StreamingRepository
    /** Amis, présence, messages, soirées (SocialRepositories.kt). */
    val social: SocialRepository
    /** Watch parties : salons et séances temps réel. */
    val party: PartyRepository
    /** Forum communautaire (catégories, sujets, réponses, réactions). */
    val forum: ForumRepository get() = EmptyForumRepository
    /** Page Sources unifiée : médiathèque de l'appareil et extensions du compte. */
    val sourceList: SourceListRepository
    /** Téléchargements hors ligne. */
    val downloads: DownloadsRepository
    /** Résolution des bandes-annonces YouTube en flux vidéo direct lisible par libmpv. */
    val trailers: TrailerStreamResolver get() = NoTrailerStreamResolver
    /** « Qui est à l'écran ? » : reconnaissance des visages sur l'appareil (défaut : aucune, casting seul). */
    val faces: FaceRepository get() = NoFaceRepository
    /** Masquage des scènes sensibles, analysées sur l'appareil (défaut : aucun). */
    val sensitive: SensitiveScenes get() = NoSensitiveScenes
    /** Import depuis Stremio, Simkl ou Nuvio (réglages › compte). */
    val migration: MigrationRepository
    /** Télécommande par téléphone (défaut : indisponible). */
    val phoneRemote: PhoneRemote get() = NoPhoneRemote
    /** Mise à jour intégrée (défaut : aucune, magasin ou démo). */
    val updates: AppUpdates get() = NoAppUpdates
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
    /** Résumé IA « En deux mots » d'une personnalité (`/lt/person-why`), null si indisponible. */
    suspend fun personWhy(id: String, language: String): String? = null
    /** Historique « vu » du profil (statistiques, carte du goût). */
    suspend fun watchedTitles(): List<WatchedTitle>
    suspend fun titleMeta(type: MediaType, id: String): TitleMeta?
    /** Lectures de l'année (rétrospective). */
    suspend fun yearPlays(year: Int): List<YearPlay>
    suspend fun ratings(): List<TitleRating>
    /** Note du profil sur 5 (demi-points), gardée sur le compte ; null la retire. */
    suspend fun setRating(title: TitleSummary, stars: Double?): Result<Unit>
    /** Sorties des titres et personnes suivis entre [from] et [to] inclus. */
    suspend fun calendar(from: CivilDate, to: CivilDate): List<CalEvent>
    /** « La sélection de la semaine » écrite par l'IA. */
    suspend fun editorial(): List<EditorialRow>
    /** « Sorties de la semaine » du lundi au dimanche de [today]. */
    suspend fun weekReleases(today: CivilDate): List<WeekRelease>
}
