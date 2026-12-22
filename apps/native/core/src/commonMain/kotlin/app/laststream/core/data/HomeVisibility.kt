package app.laststream.core.data

import app.laststream.core.model.MediaType
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.TitleFacts
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.core.repo.SourceListRepository
import app.laststream.core.repo.WatchedRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** Titres gardés par « Seulement ce que je possède » ; null quand l'option ne s'applique pas. */
internal fun SourceListRepository.homeFilter(): ((TitleSummary) -> Boolean)? =
    PlaybackPolicy.homeFilter(mode.value, ownedOnly.value, owned.value)

/**
 * Ce que l'accueil propose à ce profil (`keepVisible` de data/homeFilters.ts) : sans les titres masqués, les films déjà
 * vus, les genres exclus, ni ce qui manque à la médiathèque quand « Seulement ce que je possède » s'applique. La
 * bibliothèque, la recherche et la fiche ne passent jamais par ici.
 */
internal class HomeVisibility(
    private val settings: Settings,
    private val watched: WatchedRepository,
    private val profileId: () -> String?,
    private val owned: () -> ((TitleSummary) -> Boolean)?,
) {
    /** Une panne de lecture ne vide pas l'accueil : le filtre concerné ne s'applique pas. */
    suspend fun current(): (TitleSummary) -> Boolean = coroutineScope {
        val hidden = async { quiet { watched.hidden().map { it.type to it.id } } }
        val seen = async { quiet { watched.watched().filter { it.type == MediaType.Movie }.map { it.type to it.tmdbId } } }
        val out = (hidden.await() + seen.await()).toSet()
        val pid = profileId()
        val banned = genresOf(pid?.let { settings.get("$GENRES_KEY.$it") } ?: settings.get(GENRES_KEY))
        val owns = owned()
        val visible: (TitleSummary) -> Boolean = { t ->
            (t.type to t.id) !in out && !isBanned(t.facts, banned) && (owns == null || owns(t))
        }
        visible
    }

    private suspend fun <T> quiet(block: suspend () -> List<T>): List<T> = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        emptyList()
    }

    companion object {
        /** Même clé que les réglages (`ProfileOptions.homeGenres`). */
        const val GENRES_KEY = "laststream.homeGenres"
        private const val SOAP = 10766

        fun genresOf(raw: String?): Set<String> = raw.orEmpty().split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()

        /** Genre exclu : identifiant TMDB, ou catégorie déduite. Un titre dont les genres sont inconnus n'est jamais exclu. */
        fun isBanned(facts: TitleFacts?, banned: Set<String>): Boolean {
            if (facts == null || banned.isEmpty()) return false
            if (facts.genreIds.any { it.toString() in banned }) return true
            if ("anime" in banned && facts.isAnime) return true
            return "telenovela" in banned && SOAP in facts.genreIds && facts.originalLanguage in setOf("es", "pt")
        }
    }
}
