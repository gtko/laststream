package app.laststream.core.api

import app.laststream.core.repo.Settings
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Jeton d'un profil déverrouillé par son PIN, avec son échéance (ISO 8601). */
@Serializable
data class ProfileToken(val token: String, val expiresAt: String)

/**
 * Session persistée (même contenu que `laststream.session` de l'app web) : jeton de compte, profil actif, jetons de PIN
 * des profils, et config lastAddon chiffrée du compte (segment `{config}` des routes `/lt` et `/stream`).
 */
@Serializable
data class StoredSession(
    val token: String,
    val expiresAt: String = "",
    val username: String = "",
    val profileId: String? = null,
    val profileTokens: Map<String, ProfileToken> = emptyMap(),
    val config: String? = null,
)

/** Lecture et écriture de la session dans les `Settings` de la plateforme. */
class SessionStore(private val settings: Settings, private val clock: () -> Long) {
    private val json = Json { ignoreUnknownKeys = true }

    var current: StoredSession? = read()
        private set

    private fun read(): StoredSession? = runCatching {
        settings.get(KEY)?.let { json.decodeFromString(StoredSession.serializer(), it) }?.takeIf { it.token.isNotBlank() }
    }.getOrNull()

    private fun write(s: StoredSession?) {
        current = s
        settings.set(KEY, s?.let { json.encodeToString(StoredSession.serializer(), it) })
    }

    fun start(token: String, expiresAt: String, username: String) =
        write(StoredSession(token = token, expiresAt = expiresAt, username = username))

    fun update(transform: (StoredSession) -> StoredSession) {
        current?.let { write(transform(it)) }
    }

    fun clear() = write(null)

    /** Jeton de PIN encore valable (marge d'une minute), sinon null. */
    fun validProfileToken(profileId: String): String? {
        val t = current?.profileTokens?.get(profileId) ?: return null
        val until = parseIsoMillis(t.expiresAt) ?: return null
        return if (until - 60_000 > clock()) t.token else null
    }

    companion object {
        const val KEY = "laststream.session"
    }
}
