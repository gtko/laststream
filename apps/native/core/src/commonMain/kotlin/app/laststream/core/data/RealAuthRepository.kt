package app.laststream.core.data

import app.laststream.core.api.AccountConfigDto
import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.DeviceLoginPollDto
import app.laststream.core.api.DeviceLoginStartDto
import app.laststream.core.api.LoginDto
import app.laststream.core.api.MeDto
import app.laststream.core.api.NameDto
import app.laststream.core.api.PinDto
import app.laststream.core.api.PollDto
import app.laststream.core.api.ProfileToken
import app.laststream.core.api.ProfilesDto
import app.laststream.core.api.SessionStore
import app.laststream.core.api.ConfigWriteDto
import app.laststream.core.api.TokenDto
import app.laststream.core.api.obj
import app.laststream.core.api.parseIsoMillis
import app.laststream.core.api.str
import app.laststream.core.model.Account
import app.laststream.core.model.DeviceLogin
import app.laststream.core.model.Profile
import app.laststream.core.repo.AuthRepository
import app.laststream.core.repo.AuthState
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Comptes et profils (routes `/user` de services/core), comme apps/web/src/data/auth.ts :
 * connexion par identifiant et mot de passe ou par QR code (validé depuis un téléphone), choix du profil (PIN éventuel),
 * lecture de la config lastAddon du compte (nécessaire aux routes `/lt` et `/stream`), déconnexion.
 */
class RealAuthRepository(
    private val api: ApiClient,
    private val session: SessionStore,
    private val profileState: ProfileState,
    private val deviceName: String,
    private val clock: () -> Long,
    /** Appelé après l'ouverture d'un profil (relecture de la bibliothèque). */
    private val onProfileOpened: suspend (Profile) -> Unit = {},
) : AuthRepository {

    private val mutableState = MutableStateFlow<AuthState>(AuthState.Unknown)
    override val state: StateFlow<AuthState> = mutableState

    private var account: Account? = null
    /** Demandes de connexion par QR code en cours : code affiché → secret d'interrogation et intervalle. */
    private val pendingDevice = mutableMapOf<String, DeviceLoginStartDto>()

    init {
        api.onUnauthorized = {
            // Session expirée ou révoquée : retour à l'écran de connexion (les jetons de profil partent avec).
            session.clear()
            account = null
            profileState.activate(null, null)
            mutableState.value = AuthState.SignedOut
        }
    }

    /**
     * Restaure la session enregistrée. Sans session : `SignedOut`. Serveur injoignable : l'état reste `Unknown` et
     * l'`ApiException` (`network`) remonte, pour que l'interface propose de réessayer sans perdre la session.
     */
    override suspend fun restore() {
        val s = session.current
        if (s == null) {
            mutableState.value = AuthState.SignedOut
            return
        }
        try {
            loadAccount(preferredProfile = s.profileId)
        } catch (e: ApiException) {
            if (e.status == 401) {
                session.clear()
                mutableState.value = AuthState.SignedOut
            } else throw e
        }
    }

    override suspend fun signIn(email: String, password: String): Result<Unit> = runCatching {
        val name = email.trim().lowercase()
        val res = api.user("/login", TokenDto.serializer(), HttpMethod.Post, api.encode(LoginDto.serializer(), LoginDto(name, password)), anonymous = true)
        // Un autre compte ne réutilise jamais la config (clés, extensions) d'un compte précédent : session neuve.
        session.start(res.token, res.expiresAt, name)
        loadAccount(preferredProfile = null)
    }.rethrowCancellation()

    override suspend fun startDeviceLogin(): Result<DeviceLogin> = runCatching {
        val start = api.user("/device-login", DeviceLoginStartDto.serializer(), HttpMethod.Post, api.encode(NameDto.serializer(), NameDto(deviceName)), anonymous = true)
        pendingDevice[start.code] = start
        val left = parseIsoMillis(start.expiresAt)?.let { ((it - clock()) / 1000).toInt() }?.coerceAtLeast(0) ?: 600
        DeviceLogin(start.code, approveUrl(api.base, start.code), left, start.interval.coerceIn(1, 30))
    }.rethrowCancellation()

    /**
     * Interroge le serveur jusqu'à la validation sur le téléphone. `true` : connecté (profil éventuellement choisi) ;
     * `false` : demande expirée, refusée ou abandonnée (il faut en relancer une).
     */
    override suspend fun awaitDeviceLogin(code: String): Result<Boolean> = runCatching {
        val start = pendingDevice[code] ?: return@runCatching false
        val deadline = parseIsoMillis(start.expiresAt) ?: (clock() + 600_000)
        while (pendingDevice.containsKey(code)) {
            if (clock() >= deadline) break
            val res = try {
                api.user("/device-login/poll", DeviceLoginPollDto.serializer(), HttpMethod.Post, api.encode(PollDto.serializer(), PollDto(start.poll)), anonymous = true)
            } catch (e: ApiException) {
                if (e.code == "code_invalid" || e.code == "code_expired") break
                if (e.code != ApiException.NETWORK && e.status != 429 && e.status < 500) throw e
                null // erreur passagère : on réessaie au prochain tour
            }
            if (res?.status == "approved" && res.token != null) {
                pendingDevice.remove(code)
                session.start(res.token, res.expiresAt.orEmpty(), "")
                loadAccount(preferredProfile = res.profileId)
                return@runCatching true
            }
            delay(start.interval.coerceIn(1, 30) * 1000L)
        }
        pendingDevice.remove(code)
        false
    }.rethrowCancellation()

    override suspend fun cancelDeviceLogin(code: String) {
        val start = pendingDevice.remove(code) ?: return
        quietly { api.userUnit("/device-login/cancel", HttpMethod.Post, api.encode(PollDto.serializer(), PollDto(start.poll)), anonymous = true) }
    }

    override suspend fun selectProfile(profileId: String) {
        openProfile(profileId, null)
    }

    override suspend fun openProfile(profileId: String, pin: String?): Result<Unit> = runCatching {
        val acc = account ?: throw ApiException(ApiException.NOT_SIGNED_IN)
        val profile = acc.profiles.firstOrNull { it.id == profileId } ?: throw ApiException("profile_not_found", 404)
        if (pin != null) {
            val t = api.user("/profiles/${profileId.encodeURLPathPart()}/unlock", TokenDto.serializer(), HttpMethod.Post, api.encode(PinDto.serializer(), PinDto(pin)))
            session.update { it.copy(profileTokens = it.profileTokens + (profileId to ProfileToken(t.token, t.expiresAt))) }
        }
        if (profile.hasPin && session.validProfileToken(profileId) == null) throw ApiException(ApiException.PIN_REQUIRED, 403)
        activate(acc, profile)
    }.rethrowCancellation()

    override suspend fun leaveProfile() {
        val acc = account ?: return
        if (acc.locked) return
        session.update { it.copy(profileId = null) }
        profileState.activate(null, null)
        mutableState.value = AuthState.SignedIn(acc, null)
    }

    override suspend fun signOut() {
        if (session.current != null) quietly { api.userUnit("/logout", HttpMethod.Post) }
        session.clear()
        api.clearCache()
        account = null
        profileState.activate(null, null)
        mutableState.value = AuthState.SignedOut
    }

    /** Compte connecté (profils, verrou), null hors session. */
    internal val currentAccount: Account? get() = account

    /**
     * Relit les profils du compte après une création, une modification ou une suppression : le profil ouvert suit ses
     * changements (nom, avatar…) ; supprimé, on revient au choix du profil.
     */
    internal suspend fun reloadProfiles() {
        val acc = account ?: return
        val profiles = api.user("/profiles", ProfilesDto.serializer()).profiles.map { ProfileMapper.toModel(it, api.base) }
        val next = acc.copy(profiles = profiles)
        account = next
        val open = (mutableState.value as? AuthState.SignedIn)?.profile
        val updated = open?.let { o -> profiles.firstOrNull { it.id == o.id }?.copy(themeId = o.themeId) }
        if (open != null && updated == null) {
            session.update { it.copy(profileId = null) }
            profileState.activate(null, null)
        }
        mutableState.value = AuthState.SignedIn(next, updated)
    }

    /** Compte supprimé : la session est oubliée sans appel au serveur (elle n'existe plus). */
    internal suspend fun forget() {
        session.clear()
        api.clearCache()
        account = null
        profileState.activate(null, null)
        mutableState.value = AuthState.SignedOut
    }

    // ---------- interne ----------

    /** Lit le compte (/me) et ses profils, puis ouvre le profil préféré s'il ne demande pas de PIN (ou s'il est déverrouillé). */
    private suspend fun loadAccount(preferredProfile: String?) {
        val me = api.user("/me", MeDto.serializer())
        val profiles = api.user("/profiles", ProfilesDto.serializer()).profiles.map { ProfileMapper.toModel(it, api.base) }
        val locked = me.lockedProfileId
        val acc = Account(me.account.id, me.account.username.ifEmpty { session.current?.username }, profiles, locked = locked != null)
        if (me.account.username.isNotEmpty()) session.update { it.copy(username = me.account.username) }
        account = acc
        // Session verrouillée sur un profil invité : ce profil directement, jamais le sélecteur.
        val wanted = (locked ?: preferredProfile)?.let { id -> profiles.firstOrNull { it.id == id } }
            ?: profiles.singleOrNull()?.takeIf { !it.hasPin }
        if (wanted != null && (!wanted.hasPin || session.validProfileToken(wanted.id) != null)) {
            activate(acc, wanted)
        } else {
            session.update { it.copy(profileId = null) }
            profileState.activate(null, null)
            mutableState.value = AuthState.SignedIn(acc, null)
        }
    }

    private suspend fun activate(acc: Account, profile: Profile) {
        val settings = runCatching { profileSettings(profile.id) }.getOrNull()
        val region = settings?.str("region")
        val theme = settings?.obj("theme")?.str("id")
        ensureConfig(profile)
        session.update { it.copy(profileId = profile.id) }
        profileState.activate(profile, region)
        val shown = if (theme != null) profile.copy(themeId = theme) else profile
        mutableState.value = AuthState.SignedIn(acc, shown)
        runCatching { onProfileOpened(shown) }.onFailure { if (it is CancellationException) throw it }
    }

    private suspend fun profileSettings(id: String): JsonObject? {
        val el = api.user("/profiles/${id.encodeURLPathPart()}/settings", JsonElement.serializer(), profileId = id)
        return (el as? JsonObject)?.obj("settings")
    }

    /**
     * Config lastAddon du compte (`GET /user/account/config`, lisible par tout profil). Compte neuf : config par défaut
     * générée par le serveur (`POST /config/encode`), envoyée au compte par le profil principal.
     */
    private suspend fun ensureConfig(profile: Profile) {
        val remote = runCatching {
            api.user("/account/config", AccountConfigDto.serializer(), headers = mapOf("x-profile-id" to profile.id)).config
        }.getOrElse { if (it is CancellationException) throw it; null }
        if (!remote.isNullOrBlank()) {
            if (remote != session.current?.config) api.clearCache()
            session.update { it.copy(config = remote) }
            return
        }
        if (!session.current?.config.isNullOrBlank()) return
        val fresh = api.encodeDefaultConfig()
        session.update { it.copy(config = fresh) }
        if (profile.isMain) quietly {
            api.userUnit("/account/config", HttpMethod.Put, api.encode(ConfigWriteDto.serializer(), ConfigWriteDto(fresh)), profileId = profile.id, headers = mapOf("x-profile-id" to profile.id))
        }
    }

    companion object {
        /** Page de validation ouverte par le téléphone (même adresse que ui/qrLogin.ts du web). */
        fun approveUrl(base: String, code: String): String = base.trimEnd('/') + "/#/appareil/" + code.replace("-", "")
    }
}

/** Appel dont l'échec est sans conséquence (réseau coupé…) ; l'annulation de la coroutine remonte toujours. */
internal inline fun quietly(block: () -> Unit) {
    try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
    }
}

/** `runCatching` ne doit jamais avaler l'annulation d'une coroutine. */
internal fun <T> Result<T>.rethrowCancellation(): Result<T> =
    onFailure { if (it is CancellationException) throw it }
