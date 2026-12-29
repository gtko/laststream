package app.laststream.ui.screens.search

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.NavColumn
import app.laststream.ui.design.rememberNavColumns
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalRemoteTargets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Attente après la dernière frappe avant de chercher (search.ts `DEBOUNCE_MS`). */
private const val DEBOUNCE_MS = 300L

/** État d'une recherche ou d'une exploration filtrée. */
internal sealed interface SearchState {
    data object Idle : SearchState
    data object Loading : SearchState
    data class Done(
        val query: String,
        val rawItems: List<TitleSummary>,
        val isDiscover: Boolean = false,
        val page: Int = 1,
        val canLoadMore: Boolean = false,
    ) : SearchState
    data object Failed : SearchState
}

/** Contrôleur de la grille de résultats, des filtres et de l'exploration. */
internal class SearchCallbacks(
    val filters: SearchFilters,
    val services: List<StreamingService>,
    val visibleCount: Int,
    val loadingMore: Boolean,
    val onFilters: (SearchFilters) -> Unit,
    val onPickMood: (SearchMoodItem) -> Unit,
    val onPickStudio: (SearchStudioItem) -> Unit,
    val onPickService: (StreamingService) -> Unit,
    val onLoadMore: () -> Unit,
)

/** État mutable interne de [SearchScreen]. */
private class SearchController(
    val query: TextFieldState,
    val graph: AppGraph,
    val scope: CoroutineScope,
) {
    var filters: SearchFilters by mutableStateOf(SearchFilters())
    var services: List<StreamingService> by mutableStateOf(emptyList())
    var recent: List<String> by mutableStateOf(SearchParityModel.parseRecent(graph.settings.get(SearchParityModel.RECENT_KEY)))
    var state: SearchState by mutableStateOf(SearchState.Idle)
    var visibleCount: Int by mutableIntStateOf(SearchExploreModel.PAGE_SIZE)
    var loadingMore: Boolean by mutableStateOf(false)

    fun recordRecent(q: String) {
        val updated = SearchParityModel.recordRecent(recent, q)
        recent = updated
        graph.settings.set(SearchParityModel.RECENT_KEY, SearchParityModel.encodeRecent(updated))
    }

    fun clearRecent() {
        recent = emptyList()
        graph.settings.set(SearchParityModel.RECENT_KEY, null)
    }

    fun pickMood(m: SearchMoodItem) {
        filters = SearchFilters(
            media = SearchMediaFilter.Movies,
            genre = m.genreMovie,
            minRating = m.minRating,
            decade = m.decade,
        )
    }

    fun loadMore() {
        val done = state as? SearchState.Done ?: return
        if (!done.isDiscover) {
            visibleCount += SearchExploreModel.PAGE_SIZE
            return
        }
        if (loadingMore) return
        loadingMore = true
        scope.launch {
            val nextPage = done.page + 1
            val more = runCatching {
                graph.discovery.discover(SearchExploreModel.toDiscoverQuery(filters, services), page = nextPage)
            }.getOrElse { emptyList() }
            val merged = (done.rawItems + more).distinctBy { "${it.type}:${it.id}" }
            state = done.copy(
                rawItems = merged,
                page = nextPage,
                canLoadMore = more.isNotEmpty() && merged.size > done.rawItems.size,
            )
            loadingMore = false
        }
    }

    fun callbacks(): SearchCallbacks = SearchCallbacks(
        filters = filters,
        services = services,
        visibleCount = visibleCount,
        loadingMore = loadingMore,
        onFilters = { filters = it },
        onPickMood = ::pickMood,
        onPickStudio = { studio -> query.setTextAndPlaceCursorAtEnd(studio.query) },
        onPickService = { svc -> filters = filters.copy(serviceSlug = svc.slug) },
        onLoadMore = ::loadMore,
    )
}

/**
 * Recherche avancée (search.ts, searchTv.ts, searchExplore.ts, searchStudio.ts) :
 * - Mise en page 2 colonnes sur bureau (~270 dp à gauche : champ, suggestions en direct, récentes) ;
 * - Carte « MEILLEUR RÉSULTAT », onglets avec compteurs, collections en mosaïque, section studio et grille 5 colonnes ;
 * - Champ vide : Tendances + Exploration par humeur, studios illustrés, services et collections.
 */
@Composable
fun SearchScreen() {
    val graph = LocalAppGraph.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val scope = rememberCoroutineScope()
    val memory = rememberFocusMemory()
    val query = rememberTextFieldState()
    val ctrl = remember(graph, query) { SearchController(query, graph, scope) }

    SearchEffects(ctrl, graph)
    // Texte tapé sur le téléphone qui sert de télécommande.
    val fromPhone = LocalRemoteTargets.current.search
    LaunchedEffect(fromPhone) {
        fromPhone.collect { q ->
            if (q == null) return@collect
            query.setTextAndPlaceCursorAtEnd(q)
            fromPhone.value = null
        }
    }

    val loadedItems = (ctrl.state as? SearchState.Done)?.rawItems.orEmpty()
    val suggestions = SearchParityModel.suggestionsFor(query.text.toString(), loadedItems, cache.trending.orEmpty())
    val sidebar = SearchSidebarActions(
        suggestions = suggestions,
        recent = ctrl.recent,
        onPickSuggestion = { title -> query.setTextAndPlaceCursorAtEnd(title) },
        onPickRecent = { q -> query.setTextAndPlaceCursorAtEnd(q) },
        onClearRecent = ctrl::clearRecent,
    )

    val entry = remember { FocusRequester() }
    var settled by remember { mutableStateOf(false) }
    if (!settled && isSettled(query, ctrl.state)) settled = true
    RestoreFocus(memory, ready = settled) { entry }
    when {
        metrics.isTv -> SideLayout(query, ctrl.state, memory, entry, tv = true, sidebar = sidebar, cb = ctrl.callbacks())
        metrics.isMobile -> MobileLayout(query, ctrl.state, memory, cb = ctrl.callbacks())
        else -> SideLayout(query, ctrl.state, memory, entry, tv = false, sidebar = sidebar, cb = ctrl.callbacks())
    }
}

private fun isSettled(query: TextFieldState, state: SearchState): Boolean =
    query.text.isBlank() || state is SearchState.Done || state is SearchState.Failed

@OptIn(FlowPreview::class)
@Composable
private fun SearchEffects(ctrl: SearchController, graph: AppGraph) {
    val cache = LocalCatalogCache.current
    LaunchedEffect(Unit) {
        if (cache.trending == null) runCatching { graph.catalog.trending() }.getOrNull()?.let { cache.trending = it }
        ctrl.services = runCatching { graph.discovery.services() }.getOrElse { emptyList() }
    }
    LaunchedEffect(ctrl.query, ctrl.filters, ctrl.services) {
        var first = true
        snapshotFlow { ctrl.query.text.toString().trim() }
            .distinctUntilChanged()
            .map { q -> if (q.isEmpty()) "" else q }
            .debounce { q -> if (q.isEmpty() || first) 0L else DEBOUNCE_MS }
            .collectLatest { q ->
                first = false
                ctrl.visibleCount = SearchExploreModel.PAGE_SIZE
                val next = runSearchOrDiscover(q, ctrl.filters, ctrl.services, graph)
                ctrl.state = next
                if (q.length >= 2 && next is SearchState.Done) ctrl.recordRecent(q)
            }
    }
}

private suspend fun runSearchOrDiscover(
    q: String,
    filters: SearchFilters,
    services: List<StreamingService>,
    graph: AppGraph,
): SearchState {
    if (q.isEmpty() && !filters.hasDiscoverCriteria) return SearchState.Idle
    return try {
        if (q.isEmpty()) {
            val res = graph.discovery.discover(SearchExploreModel.toDiscoverQuery(filters, services), page = 1)
            SearchState.Done("", res, isDiscover = true, page = 1, canLoadMore = res.isNotEmpty())
        } else {
            val res = graph.catalog.search(q)
            SearchState.Done(q, res, isDiscover = false, page = 1, canLoadMore = false)
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        SearchState.Failed
    }
}

/** TV et bureau : colonne gauche (~270 dp bureau / clavier TV), résultats à droite. */
@Composable
private fun SideLayout(
    query: TextFieldState,
    state: SearchState,
    memory: FocusMemory,
    entry: FocusRequester,
    tv: Boolean,
    sidebar: SearchSidebarActions,
    cb: SearchCallbacks,
) {
    val metrics = LocalLsMetrics.current
    val screen = LocalLsScreen.current
    val vw = (screen?.width ?: 1280.dp) / 100f
    val vh = (screen?.height ?: 720.dp) / 100f
    val colW = if (tv) (vw * 28f).coerceIn(300.dp, 420.dp) else (vw * 21f).coerceIn(255.dp, 285.dp)
    val gap = (vw * 2.5f).coerceIn(24.dp, 40.dp)
    val top = if (tv) (vh * 5f).coerceIn(28.dp, 56.dp) else metrics.topbarHeight + 20.dp

    val columns = rememberNavColumns("saisie", "résultats")
    Row(Modifier.fillMaxSize().padding(start = if (tv) (vw * 2.5f).coerceIn(20.dp, 40.dp) else metrics.gutter)) {
        val sideMod = Modifier.width(colW).padding(top = top, bottom = 32.dp)
        NavColumn(columns, 0) {
            if (tv) TvSearchSidebar(query, entry, sidebar.suggestions, sidebar.onPickSuggestion, sideMod)
            else DesktopSearchSidebar(query, entry, sidebar, sideMod)
        }
        Box(Modifier.width(gap))
        val results = Modifier.weight(1f)
        NavColumn(columns, 1) { SearchResultsGrid(state, memory, cb, results, top = top, start = 0.dp) }
    }
}

/** Téléphone : champ en haut de page, résultats dessous. */
@Composable
private fun MobileLayout(query: TextFieldState, state: SearchState, memory: FocusMemory, cb: SearchCallbacks) {
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 12.dp, bottom = 4.dp)) {
            LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = false)
        }
        SearchResultsGrid(state, memory, cb, Modifier.weight(1f), top = 16.dp, start = metrics.gutter)
    }
}
