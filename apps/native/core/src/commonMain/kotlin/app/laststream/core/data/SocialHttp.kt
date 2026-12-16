package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonElement

/**
 * Appels `/user/social<chemin>` au nom du profil actif (`social()` de socialHttp.ts) : `X-Profile-Id` (sans lui le serveur
 * répond 400 `profile_required`) et `X-Profile-Token` si ce profil a un PIN valable.
 */
class SocialHttp(val api: ApiClient, private val profileState: ProfileState) {
    /** Profil actif (pid social), ou `no_profile`. */
    fun pid(): String = profileState.profile?.id ?: throw ApiException(ApiException.NO_PROFILE)

    /** Profil actif ou null. */
    val activePid: String? get() = profileState.profile?.id

    suspend fun <T> read(path: String, ser: KSerializer<T>): T {
        val pid = pid()
        return api.user(SOCIAL + path, ser, profileId = pid, headers = mapOf(PROFILE_HEADER to pid))
    }

    suspend fun <T> write(path: String, ser: KSerializer<T>, method: HttpMethod, body: JsonElement? = null): T {
        val pid = pid()
        return api.user(SOCIAL + path, ser, method, body, profileId = pid, headers = mapOf(PROFILE_HEADER to pid))
    }

    suspend fun command(path: String, method: HttpMethod, body: JsonElement? = null): Result<Unit> = runCatching {
        val pid = pid()
        api.userUnit(SOCIAL + path, method, body, profileId = pid, headers = mapOf(PROFILE_HEADER to pid))
    }.rethrowCancellation()

    fun <T> encode(ser: KSerializer<T>, value: T): JsonElement = api.encode(ser, value)

    companion object {
        const val SOCIAL = "/social"
        const val PROFILE_HEADER = "x-profile-id"

        /** Segment de chemin encodé. */
        fun seg(s: String): String = s.encodeURLPathPart()
    }
}
