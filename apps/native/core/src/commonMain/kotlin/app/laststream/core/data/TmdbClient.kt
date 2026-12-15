package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.serialization.json.JsonObject

/**
 * Appels TMDB via `/{config}/lt/tmdb/…` (liste blanche du serveur), avec la langue et la région du profil, comme `tmdb()`
 * de apps/web/src/data/lt.ts.
 */
class TmdbClient(private val api: ApiClient, private val state: ProfileState) {

    suspend fun get(path: String, params: Map<String, String?> = emptyMap()): JsonObject {
        val base = mapOf("region" to state.locale.region, "language" to state.locale.tag)
        return api.lt("tmdb/$path", base + params) as? JsonObject ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }

    /** Titre court d'un identifiant TMDB (fiche de base, en cache). */
    suspend fun summary(type: MediaType, id: String): TitleSummary? =
        TmdbMapper.summary(get("${TmdbMapper.typeSegment(type)}/$id"), state.locale, type, state.strings.untitled)
}
