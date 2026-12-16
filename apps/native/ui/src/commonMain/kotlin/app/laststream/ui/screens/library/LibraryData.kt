package app.laststream.ui.screens.library

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedEntry
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.WatchedRepository
import app.laststream.ui.nav.LibraryTab
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/** Titres affichés pour un onglet (`tab`) ; `hasMore` : « Vus » a d'autres entrées au-delà de la limite demandée. */
internal data class TabRows(val titles: List<TitleSummary>, val hasMore: Boolean = false, val tab: LibraryTab? = null)

/** Taille d'une page « Vus » : un appel de fiche par entrée, donc plafonné ; on en charge davantage à la demande. */
internal const val WATCHED_PAGE = 60

private const val DETAIL_PARALLEL = 6

/**
 * Titres de l'onglet, dans l'ordre serveur. « Ma bibliothèque » est la « Ma liste » partagée avec la fiche
 * (`AppGraph.library`, relue ici). « Vus » ne connaît que type et identifiant TMDB : les [limit] premières entrées sont
 * enrichies (titre, affiche) via la fiche du catalogue, avec un libellé lisible si la fiche est introuvable.
 */
internal suspend fun loadTab(graph: AppGraph, tab: LibraryTab, limit: Int): TabRows = when (tab) {
    LibraryTab.WatchLater -> TabRows(graph.watched.watchLater())
    LibraryTab.Library -> TabRows(graph.library.also { it.refresh() }.myList.value)
    LibraryTab.Hidden -> TabRows(graph.watched.hidden())
    LibraryTab.Watched -> extendWatched(graph.watched, graph.catalog, TabRows(emptyList()), limit)
}.copy(tab = tab)

/**
 * « Vus » jusqu'à [limit] entrées en gardant les titres de [have] déjà enrichis : seule la nouvelle tranche appelle le
 * catalogue (« Afficher plus » ne relit pas ce qui est déjà affiché).
 */
internal suspend fun extendWatched(repo: WatchedRepository, catalog: CatalogRepository, have: TabRows, limit: Int): TabRows {
    val all = repo.watched()
    val kept = have.titles.take(limit)
    val fresh = enrich(catalog, all.take(limit).drop(kept.size))
    return TabRows(kept + fresh, all.size > limit, LibraryTab.Watched)
}

private suspend fun enrich(catalog: CatalogRepository, entries: List<WatchedEntry>): List<TitleSummary> = coroutineScope {
    val gate = Semaphore(DETAIL_PARALLEL)
    entries.map { e -> async { gate.withPermit { summaryOf(catalog, e) } } }.awaitAll()
}

private suspend fun summaryOf(catalog: CatalogRepository, entry: WatchedEntry): TitleSummary {
    val found = try {
        catalog.detail(entry.type, entry.tmdbId).summary
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
    if (found != null && found.title.isNotBlank()) return found
    val kind = if (entry.type == MediaType.Series) tx("Série", "Series") else tx("Film", "Movie")
    return TitleSummary(entry.tmdbId, entry.type, "$kind ${entry.tmdbId}")
}

internal suspend fun applyAction(graph: AppGraph, tab: LibraryTab, title: TitleSummary) {
    when (tab) {
        LibraryTab.WatchLater -> graph.watched.setWatchLater(title, inList = false)
        LibraryTab.Library -> graph.library.setInMyList(title, inList = false)
        LibraryTab.Hidden -> graph.watched.setHidden(title, hidden = false)
        LibraryTab.Watched -> Unit
    }
}
