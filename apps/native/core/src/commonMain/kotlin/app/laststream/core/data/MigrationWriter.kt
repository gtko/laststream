package app.laststream.core.data

import app.laststream.core.api.ApiException
import app.laststream.core.model.BitfieldVideo
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationEntry
import app.laststream.core.model.MigrationIssue
import app.laststream.core.model.MigrationProblem
import app.laststream.core.model.MigrationRef
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedBitfield
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.WatchedRepository

/**
 * Écrit un import élément par élément (réf. web `data/migration/runner.ts`). Chaque écriture est idempotente : une coupure
 * réseau arrête l'import sans rien perdre, et le relancer ne crée pas de doublon.
 */
class MigrationWriter(
    private val library: LibraryRepository,
    private val watched: WatchedRepository,
    /** Titre TMDB d'un élément, null s'il est introuvable. */
    private val resolve: suspend (MediaType, MigrationRef, String) -> TitleSummary?,
    /** Épisodes d'une série selon Cinemeta, pour décoder les vus de Stremio. */
    private val videos: suspend (imdb: String) -> List<BitfieldVideo>,
    private val saveProgress: suspend (TitleSummary, EpisodeRef?, positionSec: Long, durationSec: Long) -> Unit,
) {
    private class Problem(val problem: MigrationProblem) : Exception(problem.name)

    suspend fun write(bundle: MigrationBundle, categories: Set<MigrationCategory>, onProgress: (Int, Int) -> Unit): MigrationReport {
        val todo = bundle.usable(categories)
        val done = mutableMapOf<MigrationCategory, Int>()
        val skipped = bundle.entries.mapNotNull { e -> e.skip?.let { MigrationIssue(e.title, it) } }.toMutableList()
        val failed = mutableListOf<MigrationIssue>()
        val titles = mutableMapOf<Pair<MediaType, MigrationRef>, TitleSummary?>()
        todo.forEachIndexed { i, entry ->
            try {
                val title = titles.getOrPut(entry.type to entry.ref) { resolve(entry.type, entry.ref, entry.title) } ?: throw Problem(MigrationProblem.NotOnTmdb)
                apply(entry, title)
                done[entry.category] = (done[entry.category] ?: 0) + 1
            } catch (e: Problem) {
                (if (e.problem == MigrationProblem.NoWatchedEpisode) skipped else failed) += MigrationIssue(entry.title, e.problem)
            } catch (e: ApiException) {
                if (e.isTransient) return MigrationReport(bundle.source, done, skipped, failed, remaining = todo.size - i)
                failed += MigrationIssue(entry.title, MigrationProblem.Refused)
            }
            onProgress(i + 1, todo.size)
        }
        return MigrationReport(bundle.source, done, skipped, failed)
    }

    private suspend fun apply(entry: MigrationEntry, title: TitleSummary) {
        when (entry.category) {
            MigrationCategory.Library, MigrationCategory.Favorites -> library.setInMyList(title, true)
            MigrationCategory.Watchlist -> watched.setWatchLater(title, true)
            MigrationCategory.Watched ->
                if (title.type == MediaType.Movie) watched.setWatched(MediaType.Movie, title.id, watched = true)
                else watched.setEpisodesWatched(MediaType.Series, title.id, episodesOf(entry), true)
            MigrationCategory.Progress -> saveProgress(title, entry.episodes.firstOrNull(), entry.positionSec, entry.durationSec)
        }
    }

    private suspend fun episodesOf(entry: MigrationEntry): List<EpisodeRef> {
        val field = entry.stremioWatched
        val episodes = if (field == null) entry.episodes else {
            val list = videos(entry.ref.imdb ?: throw Problem(MigrationProblem.UnreadableEpisodes))
            if (list.isEmpty()) throw Problem(MigrationProblem.UnreadableEpisodes)
            runCatching { WatchedBitfield.decode(field, list, ::zlibInflate) }.getOrNull() ?: throw Problem(MigrationProblem.UnreadableEpisodes)
        }
        return episodes.ifEmpty { throw Problem(MigrationProblem.NoWatchedEpisode) }
    }

    private val ApiException.isTransient: Boolean get() = code == ApiException.NETWORK || status == 429 || status >= 500
}

/** Décompression zlib. */
expect fun zlibInflate(bytes: ByteArray): ByteArray
