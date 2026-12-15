package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.model.FollowKind
import app.laststream.core.model.FollowedItem
import app.laststream.core.repo.FollowRepository
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
private data class FollowDto(val type: String = "", val tmdbId: Long? = null, val title: String = "", val poster: String? = null)

@Serializable
private data class FollowsDto(val items: List<FollowDto> = emptyList())

/**
 * Suivis du profil actif : `GET /user/profiles/:id/follows`, `PUT|DELETE /user/profiles/:id/follows/:type/:tmdbId`
 * (services/core/src/user/routes.ts). Sans client ni profil (démo, tests de câblage), aucun suivi et aucune écriture.
 */
class RealFollowRepository(
    private val api: ApiClient? = null,
    private val profileState: ProfileState? = null,
) : FollowRepository {
    override suspend fun list(): List<FollowedItem> {
        val client = api ?: return emptyList()
        val pid = profileState?.profile?.id ?: return emptyList()
        val dto = client.user("${base(pid)}/follows", FollowsDto.serializer(), profileId = pid)
        return dto.items.mapNotNull { item ->
            val kind = kindOf(item.type) ?: return@mapNotNull null
            val id = item.tmdbId ?: return@mapNotNull null
            FollowedItem(kind, id.toString(), item.title, item.poster)
        }
    }

    override suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean =
        list().any { it.kind == kind && it.tmdbId == tmdbId }

    override suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean) {
        val client = api ?: return
        val pid = profileState?.profile?.id ?: throw ApiException(ApiException.NO_PROFILE)
        val path = "${base(pid)}/follows/${typeOf(kind)}/${tmdbId.encodeURLPathPart()}"
        if (following) {
            client.userUnit(path, HttpMethod.Put, buildJsonObject { put("title", title.trim().ifBlank { tmdbId }.take(MAX_TITLE)); put("notify", false) }, profileId = pid)
        } else {
            client.userUnit(path, HttpMethod.Delete, profileId = pid)
        }
    }

    private fun base(pid: String) = "/profiles/${pid.encodeURLPathPart()}"

    private fun typeOf(kind: FollowKind): String = when (kind) {
        FollowKind.Movie -> "movie"
        FollowKind.Series -> "series"
        FollowKind.Person -> "person"
    }

    private fun kindOf(type: String): FollowKind? = FollowKind.entries.firstOrNull { typeOf(it) == type }

    private companion object {
        const val MAX_TITLE = 200
    }
}
