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
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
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

/** Attente après la dernière frappe avant de chercher (search.ts `DEBOUNCE_MS`). */
private const val DEBOUNCE_MS = 300L

/** État d'une recherche : rien (tendances), en cours, résultats ou erreur. */
private sealed interface SearchState {
    data object Idle : SearchState
    data object Loading : SearchState
    data class Done(val query: String, val items: List<TitleSummary>) : SearchState
    data object Failed : SearchState
}

/**
 * Recherche (search.ts, searchTv.ts) :
 * - TV : colonne de gauche avec le champ (lecture seule) et le clavier à l'écran, résultats à droite ;
 * - bureau : même mise en page à la souris, champ texte et aide à gauche ;
 * - téléphone : champ en haut, résultats dessous.
 * Champ vide : « Tendances de la semaine ». La recherche part 300 ms après la dernière frappe.
 */
@OptIn(FlowPreview::class)
@Composable
fun SearchScreen() {
    val graph = LocalAppGraph.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val memory = rememberFocusMemory()
    val query = rememberTextFieldState()
    var state by remember { mutableStateOf<SearchState>(SearchState.Idle) }

    LaunchedEffect(Unit) {
        if (cache.trending == null) runCatching { graph.catalog.trending() }.getOrNull()?.let { cache.trending = it }
    }
    LaunchedEffect(query) {
        // Requête restaurée (retour arrière) : pas d'anti-rebond pour la première recherche.
        var first = true
        snapshotFlow { query.text.toString().trim() }
            .distinctUntilChanged()
            .map { q -> if (q.isEmpty()) "" else q }
            .debounce { q -> if (q.isEmpty() || first) 0L else DEBOUNCE_MS }
            .collectLatest { q ->
                first = false
                if (q.isEmpty()) {
                    state = SearchState.Idle
                    return@collectLatest
                }
                if ((state as? SearchState.Done)?.query == q) return@collectLatest
                state = SearchState.Loading
                state = try {
                    SearchState.Done(q, graph.catalog.search(q))
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Throwable) {
                    SearchState.Failed
                }
            }
    }

    val entry = remember { FocusRequester() }
    // Au retour d'une fiche, la requête est restaurée : on attend ses résultats (une seule fois) pour rendre le
    // focus à la carte quittée plutôt qu'au clavier.
    var settled by remember { mutableStateOf(false) }
    if (!settled && (query.text.isBlank() || state is SearchState.Done || state is SearchState.Failed)) settled = true
    RestoreFocus(memory, ready = settled) { entry }
    when {
        metrics.isTv -> SideLayout(query, state, memory, entry, tv = true)
        metrics.isMobile -> MobileLayout(query, state, memory)
        else -> SideLayout(query, state, memory, entry, tv = false)
    }
}

/** TV et bureau : colonne du champ à gauche (`.tvs-kb`), résultats à droite. */
@Composable
private fun SideLayout(query: TextFieldState, state: SearchState, memory: FocusMemory, entry: FocusRequester, tv: Boolean) {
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
        Results(state, memory, Modifier.weight(1f), top = top, minCell = 150.dp, start = 0.dp)
    }
}

/** Téléphone : champ en haut de page (dans la barre du haut du web), résultats dessous. */
@Composable
private fun MobileLayout(query: TextFieldState, state: SearchState, memory: FocusMemory) {
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 12.dp, bottom = 4.dp)) {
            LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = false)
        }
        Results(state, memory, Modifier.weight(1f), top = 16.dp, minCell = 104.dp, start = metrics.gutter)
    }
}

/** Résultats : tendances (rangée) quand le champ est vide, sinon grille de jaquettes (`.srch-grid`). */
@Composable
private fun Results(state: SearchState, memory: FocusMemory, modifier: Modifier, top: Dp, minCell: Dp, start: Dp) {
    val t = ShellText.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val type = LocalLsType.current
    val open: (TitleSummary) -> Unit = { nav.go(Route.Detail(it.type, it.id)) }
    val mobile = metrics.isMobile
    val vw = (LocalLsScreen.current?.width ?: 1280.dp) / 100f
    val trendingWidth = if (mobile) metrics.posterWidth * 0.93f else (vw * 12f).coerceIn(140.dp, 220.dp)
    val ring = metrics.ringRoom
    LazyVerticalGrid(
        GridCells.Adaptive(minCell),
        modifier.fillMaxSize(),
        state = rememberLazyGridState(),
        contentPadding = PaddingValues(start = start, end = metrics.gutter, top = top, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (mobile) 18.dp else 26.dp),
    ) {
        when (state) {
            SearchState.Idle -> {
                val trending = cache.trending
                item(span = { GridItemSpan(maxLineSpan) }, key = "trending") {
                    Column {
                        LsText(t.s.trendingThisWeek, Modifier.padding(start = 0.dp, bottom = 0.dp), style = type.rowTitle, maxLines = 1)
                        if (trending == null) {
                            val shimmer = rememberShimmer()
                            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(metrics.rowItemGap)) {
                                repeat(6) { LsSkeleton(Modifier.width(trendingWidth).height(trendingWidth * 1.5f), shimmer = shimmer) }
                            }
                        } else {
                            // La rangée déborde à droite jusqu'au bord de l'écran, comme `.srch-row` (marge de fin = gutter).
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
            }
            SearchState.Loading -> item(span = { GridItemSpan(maxLineSpan) }, key = "loading") {
                LsText(t.searching, style = type.body15, color = LocalLsColors.current.dim)
            }
            SearchState.Failed -> item(span = { GridItemSpan(maxLineSpan) }, key = "failed") {
                LsText(t.s.somethingWentWrong, style = type.body15, color = LocalLsColors.current.dim)
            }
            is SearchState.Done -> {
                if (state.items.isEmpty()) {
                    item(span = { GridItemSpan(maxLineSpan) }, key = "none") {
                        LsText(t.s.noResults, style = type.body15, color = LocalLsColors.current.dim)
                    }
                } else {
                    item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
                        LsText(t.results, style = type.rowTitle, maxLines = 1)
                    }
                    items(state.items, key = { "${it.type}:${it.id}" }) {
                        PosterCard(
                            it.title, it.posterUrl, { open(it) }, Modifier.fillMaxWidth().focusKey(memory, "res:${it.type}:${it.id}"),
                            subtitle = subtitleOf(it), overlay = overlayOf(it), width = Dp.Unspecified,
                        )
                    }
                }
            }
        }
    }
}
