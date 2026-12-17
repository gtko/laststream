package app.laststream.ui.screens.search

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.OnScreenKeyboard
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.overlayOf
import app.laststream.ui.screens.browse.subtitleOf
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Attente après la dernière frappe avant de chercher (search.ts `DEBOUNCE_MS`). */
private const val DEBOUNCE_MS = 300L

/** État d'une recherche ou d'une exploration filtrée. */
private sealed interface SearchState {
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
private class SearchCallbacks(
    val filters: SearchFilters,
    val services: List<StreamingService>,
    val visibleCount: Int,
    val loadingMore: Boolean,
    val onFilters: (SearchFilters) -> Unit,
    val onPickMood: (SearchMoodItem) -> Unit,
    val onPickStudio: (SearchStudioItem) -> Unit,
    val onLoadMore: () -> Unit,
)

/**
 * Recherche avancée (search.ts, searchTv.ts, searchExplore.ts, searchStudio.ts) :
 * - Filtres Type / Genre / Décennie / Note min / Service / Tri ;
 * - Champ vide : Tendances + Exploration par humeurs, studios et collections ;
 * - Pagination / « Charger plus » sur les résultats et les découvertes filtrées.
 */
@OptIn(FlowPreview::class)
@Composable
fun SearchScreen() {
    val graph = LocalAppGraph.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val scope = rememberCoroutineScope()
    val memory = rememberFocusMemory()
    val query = rememberTextFieldState()
    var filters by remember { mutableStateOf(SearchFilters()) }
    var services by remember { mutableStateOf<List<StreamingService>>(emptyList()) }
    var state by remember { mutableStateOf<SearchState>(SearchState.Idle) }
    var visibleCount by remember { mutableIntStateOf(SearchExploreModel.PAGE_SIZE) }
    var loadingMore by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        if (cache.trending == null) runCatching { graph.catalog.trending() }.getOrNull()?.let { cache.trending = it }
        services = runCatching { graph.discovery.services() }.getOrElse { emptyList() }
    }

    LaunchedEffect(query, filters, services) {
        var first = true
        snapshotFlow { query.text.toString().trim() }
            .distinctUntilChanged()
            .map { q -> if (q.isEmpty()) "" else q }
            .debounce { q -> if (q.isEmpty() || first) 0L else DEBOUNCE_MS }
            .collectLatest { q ->
                first = false
                visibleCount = SearchExploreModel.PAGE_SIZE
                state = runSearchOrDiscover(q, filters, services, graph)
            }
    }

    val callbacks = SearchCallbacks(
        filters = filters,
        services = services,
        visibleCount = visibleCount,
        loadingMore = loadingMore,
        onFilters = { filters = it },
        onPickMood = { m ->
            filters = SearchFilters(
                media = SearchMediaFilter.Movies,
                genre = m.genreMovie,
                minRating = m.minRating,
                decade = m.decade,
            )
        },
        onPickStudio = { studio -> query.setTextAndPlaceCursorAtEnd(studio.query) },
        onLoadMore = {
            val done = state as? SearchState.Done ?: return@SearchCallbacks
            if (!done.isDiscover) {
                visibleCount += SearchExploreModel.PAGE_SIZE
                return@SearchCallbacks
            }
            if (loadingMore) return@SearchCallbacks
            loadingMore = true
            scope.launch {
                val nextPage = done.page + 1
                val more = runCatching {
                    graph.discovery.discover(SearchExploreModel.toDiscoverQuery(filters, services), page = nextPage)
                }.getOrElse { emptyList() }
                val merged = (done.rawItems + more).distinctBy { "${it.type}:${it.id}" }
                state = done.copy(rawItems = merged, page = nextPage, canLoadMore = more.isNotEmpty() && merged.size > done.rawItems.size)
                loadingMore = false
            }
        },
    )

    val entry = remember { FocusRequester() }
    var settled by remember { mutableStateOf(false) }
    if (!settled && (query.text.isBlank() || state is SearchState.Done || state is SearchState.Failed)) settled = true
    RestoreFocus(memory, ready = settled) { entry }
    when {
        metrics.isTv -> SideLayout(query, state, memory, entry, tv = true, cb = callbacks)
        metrics.isMobile -> MobileLayout(query, state, memory, cb = callbacks)
        else -> SideLayout(query, state, memory, entry, tv = false, cb = callbacks)
    }
}

private suspend fun runSearchOrDiscover(
    q: String,
    filters: SearchFilters,
    services: List<StreamingService>,
    graph: app.laststream.core.repo.AppGraph,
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

/** TV et bureau : colonne du champ à gauche (`.tvs-kb`), résultats à droite. */
@Composable
private fun SideLayout(
    query: TextFieldState,
    state: SearchState,
    memory: FocusMemory,
    entry: FocusRequester,
    tv: Boolean,
    cb: SearchCallbacks,
) {
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    val screen = LocalLsScreen.current
    val vw = (screen?.width ?: 1280.dp) / 100f
    val vh = (screen?.height ?: 720.dp) / 100f
    val colW = if (tv) (vw * 28f).coerceIn(300.dp, 440.dp) else (vw * 24f).coerceIn(260.dp, 360.dp)
    val gap = (vw * 3.2f).coerceIn(28.dp, 56.dp)
    val top = if (tv) (vh * 5f).coerceIn(28.dp, 56.dp) else metrics.topbarHeight + 20.dp
    Row(Modifier.fillMaxSize().padding(start = (vw * 3f).coerceIn(24.dp, 48.dp))) {
        Column(Modifier.width(colW).padding(top = top), verticalArrangement = Arrangement.spacedBy((vh * 2f).coerceIn(12.dp, 18.dp))) {
            if (tv) {
                LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = true)
                OnScreenKeyboard(
                    onChar = { c -> query.edit { append(c) } },
                    onBackspace = { query.edit { if (length > 0) replace(length - 1, length, "") } },
                    onClear = { query.clearText() },
                    modifier = Modifier.focusRequester(entry).focusGroup(),
                )
            } else {
                Box(Modifier.focusRequester(entry).focusGroup()) {
                    LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = false)
                }
                LsText(t.searchHint, style = LocalLsType.current.bodySmall.copy(fontSize = 14.sp), color = LocalLsColors.current.muted)
            }
        }
        Box(Modifier.width(gap))
        Results(state, memory, cb, Modifier.weight(1f), top = top, minCell = 150.dp, start = 0.dp)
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
        Results(state, memory, cb, Modifier.weight(1f), top = 16.dp, minCell = 104.dp, start = metrics.gutter)
    }
}

/** Résultats : barre de filtres en tête, exploration quand vide, grille paginée sinon. */
@Composable
private fun Results(
    state: SearchState,
    memory: FocusMemory,
    cb: SearchCallbacks,
    modifier: Modifier,
    top: Dp,
    minCell: Dp,
    start: Dp,
) {
    val t = ShellText.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val type = LocalLsType.current
    val french = Strings.current.code != "en"
    val open: (TitleSummary) -> Unit = { nav.go(Route.Detail(it.type, it.id)) }
    val mobile = metrics.isMobile
    val vw = (LocalLsScreen.current?.width ?: 1280.dp) / 100f
    val trendingWidth = if (mobile) metrics.posterWidth * 0.93f else (vw * 12f).coerceIn(140.dp, 220.dp)

    LazyVerticalGrid(
        GridCells.Adaptive(minCell),
        modifier.fillMaxSize(),
        state = rememberLazyGridState(),
        contentPadding = PaddingValues(start = start, end = metrics.gutter, top = top, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (mobile) 18.dp else 26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "filters") {
            SearchFiltersBar(filters = cb.filters, services = cb.services, onChange = cb.onFilters)
        }
        when (state) {
            SearchState.Idle -> idleItems(cache.trending, trendingWidth, metrics.ringRoom, memory, cb, open) { nav.go(Route.Folder(it.id)) }
            SearchState.Loading -> item(span = { GridItemSpan(maxLineSpan) }, key = "loading") {
                LsText(t.searching, style = type.body15, color = LocalLsColors.current.dim)
            }
            SearchState.Failed -> item(span = { GridItemSpan(maxLineSpan) }, key = "failed") {
                LsText(t.s.somethingWentWrong, style = type.body15, color = LocalLsColors.current.dim)
            }
            is SearchState.Done -> doneItems(state, cb, french, memory, open) { nav.go(Route.Folder(it.id)) }
        }
    }
}

private fun LazyGridScope.idleItems(
    trending: List<TitleSummary>?,
    trendingWidth: Dp,
    ring: Dp,
    memory: FocusMemory,
    cb: SearchCallbacks,
    open: (TitleSummary) -> Unit,
    openFolder: (CollectionFolder) -> Unit,
) {
    item(span = { GridItemSpan(maxLineSpan) }, key = "trending") {
        val t = ShellText.current
        val metrics = LocalLsMetrics.current
        Column {
            LsText(t.s.trendingThisWeek, style = LocalLsType.current.rowTitle, maxLines = 1)
            if (trending == null) {
                val shimmer = rememberShimmer()
                Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(metrics.rowItemGap)) {
                    repeat(6) { LsSkeleton(Modifier.width(trendingWidth).height(trendingWidth * 1.5f), shimmer = shimmer) }
                }
            } else {
                Box(Modifier.padding(top = 14.dp - ring.coerceAtMost(14.dp))) {
                    ContentRow(trending, key = { "${it.type}:${it.id}" }, startPadding = 0.dp) { _, it ->
                        PosterCard(
                            it.title, it.posterUrl, { open(it) }, Modifier.focusKey(memory, "trend:${it.type}:${it.id}"),
                            subtitle = subtitleOf(it), overlay = overlayOf(it), width = trendingWidth,
                        )
                    }
                }
            }
        }
    }
    item(span = { GridItemSpan(maxLineSpan) }, key = "explore") {
        SearchExploreView(onPickMood = cb.onPickMood, onPickStudio = cb.onPickStudio, onOpenFolder = openFolder)
    }
}

private fun LazyGridScope.doneItems(
    state: SearchState.Done,
    cb: SearchCallbacks,
    french: Boolean,
    memory: FocusMemory,
    open: (TitleSummary) -> Unit,
    openFolder: (CollectionFolder) -> Unit,
) {
    val collections = if (state.query.isNotBlank() && cb.filters.media == SearchMediaFilter.All) {
        SearchExploreModel.matchingCollections(state.query)
    } else {
        emptyList()
    }
    val filtered = if (state.isDiscover) state.rawItems else SearchExploreModel.applyFilters(state.rawItems, state.query, cb.filters)
    val (visible, clientHasMore) = if (state.isDiscover) filtered to state.canLoadMore else SearchExploreModel.paginate(filtered, cb.visibleCount)
    if (visible.isEmpty()) {
        if (collections.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "cols") {
                MatchingCollectionsStrip(collections = collections, onOpenFolder = openFolder)
            }
        }
        item(span = { GridItemSpan(maxLineSpan) }, key = "none") {
            LsText(ShellText.current.s.noResults, style = LocalLsType.current.body15, color = LocalLsColors.current.dim)
        }
        return
    }
    val label = if (state.isDiscover) {
        if (french) "Sélection filtrée (${filtered.size})" else "Filtered selection (${filtered.size})"
    } else {
        "${ShellText.current.results} (${filtered.size})"
    }
    item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
        LsText(label, style = LocalLsType.current.rowTitle, maxLines = 1)
    }
    items(visible, key = { "${it.type}:${it.id}" }) {
        PosterCard(
            it.title, it.posterUrl, { open(it) }, Modifier.fillMaxWidth().focusKey(memory, "res:${it.type}:${it.id}"),
            subtitle = subtitleOf(it), overlay = overlayOf(it), width = Dp.Unspecified,
        )
    }
    if (clientHasMore) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "more") {
            val btnText = if (cb.loadingMore) (if (french) "Chargement…" else "Loading…") else (if (french) "Charger plus" else "Load more")
            Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                LsButton(text = btnText, onClick = cb.onLoadMore, kind = LsButtonKind.Ghost, enabled = !cb.loadingMore)
            }
        }
    }
    if (collections.isNotEmpty()) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "cols") {
            MatchingCollectionsStrip(collections = collections, onOpenFolder = openFolder)
        }
    }
}
