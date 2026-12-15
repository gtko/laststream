package app.laststream.core.data

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedEntry
import app.laststream.core.repo.WatchedRepository

/**
 * Stub de [WatchedRepository] : aucune donnée, aucune écriture, pour ne rien casser avant le branchement sur l'API
 * (routes `/profiles/:id/watched`, `watchlater`, `library`, `hidden` de services/core/src/user/routes.ts).
 */
class RealWatchedRepository : WatchedRepository {
    override suspend fun watched(): List<WatchedEntry> = emptyList()
    override suspend fun isWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?): Boolean = false
    override suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?, watched: Boolean) {}
    override suspend fun watchLater(): List<TitleSummary> = emptyList()
    override suspend fun setWatchLater(title: TitleSummary, inList: Boolean) {}
    override suspend fun library(): List<TitleSummary> = emptyList()
    override suspend fun setInLibrary(title: TitleSummary, inList: Boolean) {}
    override suspend fun hidden(): List<TitleSummary> = emptyList()
    override suspend fun setHidden(title: TitleSummary, hidden: Boolean) {}
}
