package app.laststream.core.demo

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedEntry
import app.laststream.core.repo.WatchedRepository

/** Marques « vu » et listes en mémoire, pour la démo hors ligne : rien n'est envoyé au serveur. */
class DemoWatchedRepository : WatchedRepository {
    private data class Mark(val type: MediaType, val tmdbId: String, val episode: EpisodeRef?)

    private val marks = mutableSetOf<Mark>()
    private val watchLaterTitles = mutableListOf<TitleSummary>()
    private val libraryTitles = mutableListOf<TitleSummary>()
    private val hiddenTitles = mutableListOf<TitleSummary>()

    override suspend fun watched(): List<WatchedEntry> = marks.map { WatchedEntry(it.type, it.tmdbId) }.distinct()

    override suspend fun isWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?): Boolean =
        Mark(type, tmdbId, episode) in marks

    override suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?, watched: Boolean) {
        val mark = Mark(type, tmdbId, episode)
        if (watched) marks += mark else marks -= mark
    }

    override suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean) {
        episodes.forEach { setWatched(type, tmdbId, it, watched) }
    }

    override suspend fun watchLater(): List<TitleSummary> = watchLaterTitles.toList()
    override suspend fun setWatchLater(title: TitleSummary, inList: Boolean) = watchLaterTitles.setPresent(title, inList)
    override suspend fun library(): List<TitleSummary> = libraryTitles.toList()
    override suspend fun setInLibrary(title: TitleSummary, inList: Boolean) = libraryTitles.setPresent(title, inList)
    override suspend fun hidden(): List<TitleSummary> = hiddenTitles.toList()
    override suspend fun setHidden(title: TitleSummary, hidden: Boolean) = hiddenTitles.setPresent(title, hidden)

    private fun MutableList<TitleSummary>.setPresent(title: TitleSummary, present: Boolean) {
        removeAll { it.id == title.id }
        if (present) add(title)
    }
}
