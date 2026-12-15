package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.ConfigWriteDto
import app.laststream.core.api.SessionStore
import app.laststream.core.api.bool
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.AddonSource
import app.laststream.core.sources.AddonManifests
import io.ktor.http.HttpMethod
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Extensions de la configuration chiffrée du compte (settings.ts `buildConfig`, `autosaveSources`) : lecture par
 * `/config/decode`, enregistrement par `/config/encode` (les secrets masqués sont gardés par le serveur) puis envoi au
 * compte par le profil principal (`PUT /user/account/config`). Les champs inconnus de chaque source sont conservés.
 */
class AccountAddons(
    private val api: ApiClient,
    private val session: SessionStore,
    /** Profil principal ouvert (seul autorisé à changer les extensions), null sinon. */
    private val mainProfileId: () -> String?,
) {
    private var decoded: JsonObject? = null
    private val raw = mutableMapOf<String, JsonObject>()

    /** Extensions du compte dans leur ordre ; vide pour une config sans source. Lève si la config est illisible. */
    suspend fun load(): List<AddonSource> {
        val config = session.current?.config?.takeIf { it.isNotBlank() } ?: return emptyList()
        val cfg = api.decodeConfig(config) ?: throw ApiException(ApiException.INVALID_RESPONSE)
        decoded = cfg
        raw.clear()
        val seen = mutableMapOf<String, Int>()
        return cfg.objects("sources").mapIndexed { i, s ->
            val legacy = s.str("type") == "torznab"
            val base = if (legacy) "t:" + (s.str("baseUrl") ?: s.str("name") ?: "$i") else AddonManifests.normalizeManifestUrl(s.str("url")).ifEmpty { "new:$i" }
            val n = seen[base] ?: 0
            seen[base] = n + 1
            val key = if (n > 0) "$base#$n" else base
            raw[key] = s
            AddonSource(key, s.str("name").orEmpty(), s.str("url") ?: s.str("baseUrl").orEmpty(), s.bool("enabled") != false, legacy)
        }
    }

    /** Enregistre [list] (ordre, activation, noms, ajouts et retraits) dans la configuration du compte. */
    suspend fun save(list: List<AddonSource>) {
        val profile = mainProfileId() ?: throw ApiException(MAIN_PROFILE_ONLY)
        val kept = list.mapNotNull { a ->
            val base = raw[a.key] ?: JsonObject(mapOf("type" to JsonPrimitive("upstream"), "url" to JsonPrimitive(a.url)))
            if (base.str("type") == "upstream" && base.str("url").isNullOrBlank()) return@mapNotNull null
            val fields = base.toMutableMap()
            fields["name"] = JsonPrimitive(a.name)
            if (a.enabled) fields.remove("enabled") else fields["enabled"] = JsonPrimitive(false)
            a to JsonObject(fields)
        }
        val sources = kept.map { it.second }
        val cfg = JsonObject((decoded ?: JsonObject(emptyMap())) + ("sources" to JsonArray(sources)))
        val previous = session.current?.config
        val next = api.encodeConfig(cfg, previous)
        api.userUnit("/account/config", HttpMethod.Put, api.encode(ConfigWriteDto.serializer(), ConfigWriteDto(next)), profileId = profile, headers = mapOf("x-profile-id" to profile))
        session.update { it.copy(config = next) }
        api.clearCache()
        decoded = cfg
        kept.forEach { (a, s) -> raw[a.key] = s }
    }

    companion object {
        const val MAIN_PROFILE_ONLY = "main_profile_only"
    }
}
