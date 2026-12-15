package app.laststream.core.repo

import app.laststream.core.model.*
import kotlinx.coroutines.flow.StateFlow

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
    suspend fun selectProfile(profileId: String)
    suspend fun signOut()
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
    suspend fun refresh()
    suspend fun setInMyList(title: TitleSummary, inList: Boolean)
    suspend fun saveProgress(request: PlayRequest, positionSec: Double, durationSec: Double)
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
}
