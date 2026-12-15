package app.laststream.core.data

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.SkipSegment
import app.laststream.core.repo.SkipRepository

/** Stub de [SkipRepository] : aucun segment à sauter (route `/lt/skip/...` de services/core/src/lt/routes.ts). */
class RealSkipRepository : SkipRepository {
    override suspend fun segments(type: MediaType, imdbId: String, episode: EpisodeRef?): List<SkipSegment> = emptyList()
}
