package app.laststream.core.data

import app.laststream.core.model.FollowKind
import app.laststream.core.model.FollowedItem
import app.laststream.core.repo.FollowRepository

/** Stub de [FollowRepository] : aucun suivi, aucune écriture (routes `/profiles/:id/follows` de services/core/src/user/routes.ts). */
class RealFollowRepository : FollowRepository {
    override suspend fun list(): List<FollowedItem> = emptyList()
    override suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean = false
    override suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean) {}
}
