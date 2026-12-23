package app.laststream.ui.screens.search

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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.overlayOf
import app.laststream.ui.screens.browse.subtitleOf
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.focusKey

/** Zone de résultats : meilleur résultat, onglets avec compteurs, collections, section studio et grille 5 colonnes. */
@Composable
internal fun SearchResultsGrid(
    state: SearchState,
    memory: FocusMemory,
    cb: SearchCallbacks,
    modifier: Modifier,
    top: Dp,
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
    val screenW = LocalLsScreen.current?.width ?: 1280.dp
    val trendingWidth = if (mobile) metrics.posterWidth * 0.93f else ((screenW / 100f) * 11.5f).coerceIn(136.dp, 200.dp)
    val cells = when {
        mobile -> GridCells.Adaptive(104.dp)
        screenW >= 1100.dp -> GridCells.Fixed(5)
        else -> GridCells.Fixed(4)
    }

    LazyVerticalGrid(
        cells,
        modifier.fillMaxSize(),
        state = rememberLazyGridState(),
        contentPadding = PaddingValues(start = start, end = metrics.gutter, top = top, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 16.dp),
        verticalArrangement = Arrangement.spacedBy(if (mobile) 18.dp else 24.dp),
    ) {
        when (state) {
            SearchState.Idle -> {
                filtersBarItem(cb)
                idleItems(cache.trending, trendingWidth, metrics.ringRoom, memory, cb, open) { nav.go(Route.Folder(it.id)) }
            }
            SearchState.Loading -> {
                filtersBarItem(cb)
                statusMessageItem("loading", t.searching, type.body15)
            }
            SearchState.Failed -> {
                filtersBarItem(cb)
                statusMessageItem("failed", t.s.somethingWentWrong, type.body15)
            }
            is SearchState.Done -> doneItems(state, cb, french, memory, open) { nav.go(Route.Folder(it.id)) }
        }
    }
}

private fun LazyGridScope.filtersBarItem(
    cb: SearchCallbacks,
    counts: Map<SearchMediaFilter, Int>? = null,
    hasMoreCounts: Boolean = false,
) {
    item(span = { GridItemSpan(maxLineSpan) }, key = "filters") {
        SearchFiltersBar(
            filters = cb.filters,
            services = cb.services,
            onChange = cb.onFilters,
            counts = counts,
            hasMoreCounts = hasMoreCounts,
        )
    }
}

private fun LazyGridScope.statusMessageItem(
    key: String,
    text: String,
    style: androidx.compose.ui.text.TextStyle,
) {
    item(span = { GridItemSpan(maxLineSpan) }, key = key) {
        LsText(text, style = style, color = LocalLsColors.current.dim)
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
        TrendingStrip(trending, trendingWidth, ring, memory, open)
    }
    item(span = { GridItemSpan(maxLineSpan) }, key = "explore") {
        SearchExploreView(
            onPickMood = cb.onPickMood,
            onPickStudio = cb.onPickStudio,
            onOpenFolder = openFolder,
            services = cb.services,
            onPickService = cb.onPickService,
        )
    }
}

@Composable
private fun TrendingStrip(
    trending: List<TitleSummary>?,
    trendingWidth: Dp,
    ring: Dp,
    memory: FocusMemory,
    open: (TitleSummary) -> Unit,
) {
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

private data class DoneProjection(
    val filtered: List<TitleSummary>,
    val best: TitleSummary?,
    val visible: List<TitleSummary>,
    val hasMore: Boolean,
    val counts: Map<SearchMediaFilter, Int>,
    val collections: List<CollectionFolder>,
    val studioName: String?,
)

private fun projectDone(state: SearchState.Done, cb: SearchCallbacks): DoneProjection {
    val filtered = filteredItems(state, cb)
    val best = resolveBestHit(state, cb, filtered)
    val gridSource = removeBestFromGrid(filtered, best)
    val (visible, hasMore) = paginateGrid(state, cb, gridSource)
    val collections = resolveMatchingCollections(state, cb)
    val studioName = resolveStudioHeader(state, cb, filtered)
    return DoneProjection(filtered, best, visible, hasMore, SearchParityModel.mediaCounts(state.rawItems), collections, studioName)
}

private fun filteredItems(state: SearchState.Done, cb: SearchCallbacks): List<TitleSummary> =
    if (state.isDiscover) state.rawItems else SearchExploreModel.applyFilters(state.rawItems, state.query, cb.filters)

private fun resolveBestHit(state: SearchState.Done, cb: SearchCallbacks, filtered: List<TitleSummary>): TitleSummary? {
    if (state.isDiscover || cb.filters.media != SearchMediaFilter.All) return null
    return SearchParityModel.pickBest(filtered, state.query)
}

private fun removeBestFromGrid(filtered: List<TitleSummary>, best: TitleSummary?): List<TitleSummary> {
    if (best == null || filtered.size <= 1) return filtered
    return filtered.filterNot { it.id == best.id && it.type == best.type }
}

private fun paginateGrid(state: SearchState.Done, cb: SearchCallbacks, items: List<TitleSummary>): Pair<List<TitleSummary>, Boolean> =
    if (state.isDiscover) items to state.canLoadMore else SearchExploreModel.paginate(items, cb.visibleCount)

private fun resolveMatchingCollections(state: SearchState.Done, cb: SearchCallbacks): List<CollectionFolder> {
    if (state.query.isBlank() || cb.filters.media != SearchMediaFilter.All) return emptyList()
    return SearchExploreModel.matchingCollections(state.query)
}

private fun resolveStudioHeader(state: SearchState.Done, cb: SearchCallbacks, filtered: List<TitleSummary>): String? {
    if (state.isDiscover) return null
    val okMedia = cb.filters.media == SearchMediaFilter.All || cb.filters.media == SearchMediaFilter.Movies
    return if (okMedia) SearchParityModel.studioHeader(state.query, filtered) else null
}

private fun LazyGridScope.doneItems(
    state: SearchState.Done,
    cb: SearchCallbacks,
    french: Boolean,
    memory: FocusMemory,
    open: (TitleSummary) -> Unit,
    openFolder: (CollectionFolder) -> Unit,
) {
    val p = projectDone(state, cb)
    if (p.best != null) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "best") {
            BestResultCard(item = p.best, french = french, onOpen = { open(p.best) })
        }
    }
    filtersBarItem(cb, counts = p.counts, hasMoreCounts = p.hasMore || state.canLoadMore)
    if (p.collections.isNotEmpty()) {
        val previewArt = state.rawItems.mapNotNull { it.backdropUrl ?: it.posterUrl }.distinct().take(6)
        item(span = { GridItemSpan(maxLineSpan) }, key = "cols") {
            MatchingCollectionsStrip(collections = p.collections, onOpenFolder = openFolder, previewArt = previewArt)
        }
    }
    if (p.visible.isEmpty() && p.best == null) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "none") {
            LsText(ShellText.current.s.noResults, style = LocalLsType.current.body15, color = LocalLsColors.current.dim)
        }
        return
    }
    if (p.visible.isEmpty()) return
    item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
        ResultsSectionHeader(state.isDiscover, p.studioName, p.filtered.size, french)
    }
    items(p.visible, key = { "${it.type}:${it.id}" }) {
        PosterCard(
            it.title, it.posterUrl, { open(it) }, Modifier.fillMaxWidth().focusKey(memory, "res:${it.type}:${it.id}"),
            subtitle = subtitleOf(it), overlay = overlayOf(it), width = Dp.Unspecified,
        )
    }
    if (p.hasMore) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "more") {
            LoadMoreFooter(cb.loadingMore, french, cb.onLoadMore)
        }
    }
}

@Composable
private fun ResultsSectionHeader(isDiscover: Boolean, studioName: String?, total: Int, french: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (studioName != null) {
            StudioSectionBanner(studioName, french)
        }
        val label = resultsCountLabel(isDiscover, total, french, ShellText.current.results)
        val style = if (studioName != null) LocalLsType.current.cardMeta else LocalLsType.current.rowTitle
        val color = if (studioName != null) LocalLsColors.current.dim else LocalLsColors.current.text
        LsText(label, style = style, color = color, maxLines = 1)
    }
}

@Composable
private fun StudioSectionBanner(studioName: String, french: Boolean) {
    val title = if (french) "Films $studioName" else "$studioName Movies"
    val sub = if (french) {
        "Tous les films produits par les studios $studioName, les plus regardés d’abord."
    } else {
        "All movies produced by $studioName studios, most popular first."
    }
    LsText(title, style = LocalLsType.current.rowTitle, maxLines = 1)
    LsText(sub, style = LocalLsType.current.bodySmall.copy(fontSize = 13.sp), color = LocalLsColors.current.muted, maxLines = 2)
}

private fun resultsCountLabel(isDiscover: Boolean, total: Int, french: Boolean, resultsWord: String): String =
    when {
        isDiscover && french -> "Sélection filtrée ($total)"
        isDiscover -> "Filtered selection ($total)"
        else -> "$resultsWord ($total)"
    }

@Composable
private fun LoadMoreFooter(loadingMore: Boolean, french: Boolean, onLoadMore: () -> Unit) {
    val btnText = if (loadingMore) {
        if (french) "Chargement…" else "Loading…"
    } else {
        if (french) "Charger plus" else "Load more"
    }
    Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
        LsButton(text = btnText, onClick = onLoadMore, kind = LsButtonKind.Ghost, enabled = !loadingMore)
    }
}
