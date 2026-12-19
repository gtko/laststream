package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.InviteCheckDto
import app.laststream.core.api.PasswordDto
import app.laststream.core.api.ProfileDto
import app.laststream.core.api.RegisterDto
import app.laststream.core.api.SignupInfoDto
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.api.bool
import app.laststream.core.model.AvatarCatalog
import app.laststream.core.model.AvatarChoice
import app.laststream.core.model.AvatarCollection
import app.laststream.core.model.InviteCheck
import app.laststream.core.model.Profile
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import app.laststream.core.model.SignupInfo
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.AuthState
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLParameter
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Compte et profils sur les routes `/user` de services/core (comme data/auth.ts, userApi.ts et avatar-catalog.ts du web).
 * La gestion des profils passe par le profil principal (`X-Profile-Id` + son jeton de PIN) ; un profil change lui-même son
 * avatar, sa couleur et (adulte) son code. Les profils relus sont publiés par [auth].
 */
class RealAccountRepository(private val api: ApiClient, private val auth: RealAuthRepository) : AccountRepository {

    override suspend fun signupInfo(): SignupInfo = try {
        val d = api.user("/signup-info", SignupInfoDto.serializer(), anonymous = true)
        SignupInfo(d.serverEmpty, d.inviteOnly, d.maintenance)
    } catch (e: ApiException) {
        SignupInfo()
    }

    override suspend fun checkInvite(code: String): InviteCheck = try {
        val d = api.user("/invites/check?code=" + code.encodeURLParameter(), InviteCheckDto.serializer(), anonymous = true)
        InviteCheck(d.valid, d.inviter?.name?.takeIf { it.isNotBlank() }, d.reason)
    } catch (e: ApiException) {
        // Serveur injoignable : le code sera vérifié à l'inscription (comme le web).
        InviteCheck(valid = e.code == ApiException.NETWORK, reason = e.code)
    }

    override suspend fun signUp(username: String, password: String, invite: String?): Result<Unit> = runCatching {
        val name = username.trim().lowercase()
        api.userUnit("/register", HttpMethod.Post, api.encode(RegisterDto.serializer(), RegisterDto(name, password, invite?.takeIf { it.isNotBlank() })), anonymous = true)
        auth.signIn(name, password).getOrThrow()
    }.rethrowCancellation()

    override suspend fun createProfile(draft: ProfileDraft): Result<Profile> = runCatching {
        val actor = mainId()
        val body = profileBody(draft.copy(clearAvatar = false, clearPin = false))
        val dto = api.user("/profiles", ProfileDto.serializer(), HttpMethod.Post, body, profileId = actor, headers = actorHeader(actor))
        auth.reloadProfiles()
        ProfileMapper.toModel(dto, api.base)
    }.rethrowCancellation()

    override suspend fun updateProfile(profileId: String, draft: ProfileDraft): Result<Profile> = runCatching {
        val actor = if (selfEdit(profileId, draft)) profileId else mainId()
        val dto = api.user("/profiles/${profileId.encodeURLPathPart()}", ProfileDto.serializer(), HttpMethod.Patch, profileBody(draft), profileId = actor, headers = actorHeader(actor))
        auth.reloadProfiles()
        ProfileMapper.toModel(dto, api.base)
    }.rethrowCancellation()

    override suspend fun deleteProfile(profileId: String): Result<Unit> = runCatching {
        val actor = mainId()
        api.userUnit("/profiles/${profileId.encodeURLPathPart()}", HttpMethod.Delete, profileId = actor, headers = actorHeader(actor))
        auth.reloadProfiles()
    }.rethrowCancellation()

    override suspend fun deleteAccount(password: String): Result<Unit> = runCatching {
        api.userUnit("/account", HttpMethod.Delete, api.encode(PasswordDto.serializer(), PasswordDto(password)))
        auth.forget()
    }.rethrowCancellation()

    override suspend fun prefsOf(profileId: String): ProfilePrefs? = try {
        val el = api.user("/profiles/${profileId.encodeURLPathPart()}/settings", JsonElement.serializer(), profileId = profileId)
        (el as? JsonObject)?.obj("settings")?.let(PrefsJson::decode)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    override suspend fun savePrefs(profileId: String, prefs: ProfilePrefs): Result<Unit> = runCatching {
        val body = PrefsJson.encode(prefs)
        if (body.isNotEmpty()) api.userUnit("/profiles/${profileId.encodeURLPathPart()}/settings", HttpMethod.Put, body, profileId = profileId)
    }.rethrowCancellation()

    override suspend fun avatarCatalog(): AvatarCatalog {
        val o = api.publicJson("/avatars/catalog.json") as? JsonObject ?: throw ApiException(ApiException.INVALID_RESPONSE)
        return AvatarCatalog(
            families = o.objects("families").mapNotNull { f -> f.str("id")?.let { id -> f.str("label")?.let { id to it } } },
            collections = o.objects("collections").mapNotNull(::collectionOf),
            featured = o.strings("featured").filter { COL.matches(it) }.map { AvatarChoice(it, it.substringAfterLast(':'), ProfileMapper.avatarUrl(it, api.base).orEmpty()) },
        )
    }

    override fun avatarImage(value: String?): String? = ProfileMapper.avatarUrl(value, api.base)

    override suspend fun avatarsOf(collectionId: String): List<AvatarChoice> {
        if (!ID.matches(collectionId)) return emptyList()
        val o = api.publicJson("/avatars/c/$collectionId.json") as? JsonObject ?: return emptyList()
        return o.objects("characters").mapNotNull { c ->
            val id = c.str("id")?.takeIf { ID.matches(it) } ?: return@mapNotNull null
            val value = "col:$collectionId:$id"
            AvatarChoice(value, c.str("name") ?: id, ProfileMapper.avatarUrl(value, api.base).orEmpty())
        }
    }

    // ---------- interne ----------

    private fun collectionOf(c: JsonObject): AvatarCollection? {
        val id = c.str("id")?.takeIf { ID.matches(it) } ?: return null
        val name = c.str("name") ?: return null
        return AvatarCollection(id, name, c.str("family").orEmpty(), c.bool("kid") == true, c.strings("previews").filter { ID.matches(it) }.take(8))
    }

    private fun mainId(): String {
        val acc = auth.currentAccount ?: throw ApiException(ApiException.NOT_SIGNED_IN)
        // Compte sans profil : le premier se crée sans profil principal (il le devient).
        return acc.profiles.firstOrNull { it.isMain }?.id ?: acc.profiles.firstOrNull()?.id.orEmpty()
    }

    private fun actorHeader(actor: String): Map<String, String> = if (actor.isEmpty()) emptyMap() else mapOf("x-profile-id" to actor)

    /** Le profil ouvert change lui-même son apparence et, adulte, son code (sans passer par le profil principal). */
    private fun selfEdit(profileId: String, d: ProfileDraft): Boolean {
        val open = (auth.state.value as? AuthState.SignedIn)?.profile ?: return false
        val others = d.name != null || d.kid != null || d.kidMaxAge != null
        val pin = d.pin != null || d.clearPin
        return open.id == profileId && !others && (!pin || !open.kid)
    }

    companion object {
        private val ID = Regex("^[a-z0-9][a-z0-9-]{0,47}$")
        private val COL = Regex("^col:[a-z0-9][a-z0-9-]{0,47}:[a-z0-9][a-z0-9-]{0,47}$")

        /** Corps `ProfileInput` : seuls les champs renseignés ; null explicite pour retirer l'avatar ou le code. */
        fun profileBody(d: ProfileDraft): JsonObject = buildJsonObject {
            d.name?.let { put("name", it.trim()) }
            d.color?.let { put("avatarColor", it) }
            if (d.clearAvatar) put("avatar", JsonNull) else d.avatar?.let { put("avatar", it) }
            d.kid?.let { put("isKid", it) }
            d.kidMaxAge?.let { put("kidMaxAge", it) }
            if (d.clearPin) put("pin", JsonNull) else d.pin?.let { put("pin", it) }
        }
    }
}
