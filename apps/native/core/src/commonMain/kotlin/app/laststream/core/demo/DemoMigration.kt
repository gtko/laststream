package app.laststream.core.demo

import app.laststream.core.model.MediaType
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationEntry
import app.laststream.core.model.MigrationIssue
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.MigrationReaders
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StremioException
import app.laststream.core.model.StremioFailure
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.MigrationRepository
import app.laststream.core.repo.WatchedRepository

/** Import hors ligne : un compte Stremio factice, écrit pour de vrai dans la démo. */
class DemoMigration(private val library: LibraryRepository, private val watched: WatchedRepository, private val titles: List<TitleSummary>) : MigrationRepository {
    override suspend fun readStremio(email: String, password: String): MigrationBundle {
        if (email.isBlank() || password.isBlank()) throw StremioException(StremioFailure.Credentials)
        return MigrationReaders.parse(MigrationSource.Stremio, LIBRARY)
    }

    override suspend fun write(bundle: MigrationBundle, categories: Set<MigrationCategory>, onProgress: (Int, Int) -> Unit): MigrationReport {
        val todo = bundle.usable(categories)
        todo.forEachIndexed { i, entry ->
            save(entry, titles.find { it.id == entry.ref.tmdb?.toString() } ?: TitleSummary(entry.ref.tmdb.toString(), entry.type, entry.title))
            onProgress(i + 1, todo.size)
        }
        val skipped = bundle.entries.mapNotNull { e -> e.skip?.let { MigrationIssue(e.title, it) } }
        return MigrationReport(bundle.source, todo.groupingBy { it.category }.eachCount(), skipped, emptyList())
    }

    private suspend fun save(entry: MigrationEntry, title: TitleSummary) {
        when (entry.category) {
            MigrationCategory.Library, MigrationCategory.Favorites -> library.setInMyList(title, true)
            MigrationCategory.Watchlist -> watched.setWatchLater(title, true)
            MigrationCategory.Watched ->
                if (entry.type == MediaType.Movie) watched.setWatched(MediaType.Movie, title.id, watched = true)
                else watched.setEpisodesWatched(MediaType.Series, title.id, entry.episodes, true)
            MigrationCategory.Progress -> {
                val episode = entry.episodes.firstOrNull()
                library.saveProgress(PlayRequest(title, episode?.season, episode?.episode), entry.positionSec.toDouble(), entry.durationSec.toDouble())
            }
        }
    }

    private companion object {
        const val LIBRARY = """[
            {"_id":"tmdb:133701","name":"Tears of Steel","type":"movie","state":{"timesWatched":1}},
            {"_id":"tmdb:457","name":"Elephants Dream","type":"movie","state":{"timeOffset":120000,"duration":654000}},
            {"_id":"yt:UC1","name":"Chaîne","type":"channel","state":{}}]"""
    }
}
