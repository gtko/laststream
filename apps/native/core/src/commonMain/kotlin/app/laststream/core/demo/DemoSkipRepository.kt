package app.laststream.core.demo

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.repo.SkipRepository

/** Segments de démonstration : une intro d'une minute sur chaque épisode de série, rien pour un film. */
class DemoSkipRepository : SkipRepository {
    override suspend fun segments(type: MediaType, imdbId: String, episode: EpisodeRef?): List<SkipSegment> =
        if (type == MediaType.Series && episode != null) listOf(SkipSegment(SkipKind.Intro, 0.0, 60.0)) else emptyList()
}
