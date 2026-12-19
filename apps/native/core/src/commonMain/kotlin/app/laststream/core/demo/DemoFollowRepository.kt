package app.laststream.core.demo

import app.laststream.core.model.FollowKind
import app.laststream.core.model.FollowedItem
import app.laststream.core.repo.FollowRepository

/** Suivis en mémoire, pour la démo hors ligne. */
class DemoFollowRepository : FollowRepository {
    private val items = linkedMapOf<Pair<FollowKind, String>, FollowedItem>()

    override suspend fun list(): List<FollowedItem> = items.values.toList()

    override suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean = (kind to tmdbId) in items

    override suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean) {
        if (following) items[kind to tmdbId] = FollowedItem(kind, tmdbId, title) else items.remove(kind to tmdbId)
    }
}
