package app.laststream.ui.screens.browse

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.detail.CardPreviewOverlayHost
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException

/**
 * Pages Films et Séries du menu (hubs.ts) : titre de page puis rangées du catalogue (`HUBS`), squelettes pendant le
 * chargement, « Rien à voir ici » ou « Réessayer » si rien n'arrive. Focus initial : première affiche.
 */
@Composable
fun BrowseScreen(type: MediaType) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val rows: List<HomeRow>? = if (type == MediaType.Movie) cache.movies else cache.series
    var failed by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(type, attempt) {
        if (rows != null) return@LaunchedEffect
        failed = null
        try {
            val loaded = if (type == MediaType.Movie) graph.catalog.movies() else graph.catalog.series()
            if (type == MediaType.Movie) cache.movies = loaded else cache.series = loaded
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            failed = e
        }
    }
    val retry = remember { androidx.compose.ui.focus.FocusRequester() }
    RestoreFocus(memory, ready = rows != null || failed != null) {
        if (failed != null) retry else rows?.firstOrNull()?.items?.firstOrNull()?.let { memory.requester(cardKey(rows.first().id, it)) }
    }
    val title = if (type == MediaType.Movie) t.s.movies else t.s.series
    val open: (app.laststream.core.model.TitleSummary) -> Unit = { nav.go(Route.Detail(it.type, it.id)) }
    CardContextOverlayHost {
        CardPreviewOverlayHost(onOpen = open) {
            LazyColumn(
                Modifier.fillMaxSize(),
                state = rememberLazyListState(),
                contentPadding = PaddingValues(top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
            ) {
                // `.hub-title` puis raccourcis d'exploration, puis rangées espacées de `--rows-gap`.
                item(key = "title") { PageTitle(title, cache.appeared, Modifier.padding(bottom = 12.dp)) }
                item(key = "shortcuts") { BrowseShortcuts(nav::go) }
                when {
                    rows == null && failed == null -> item(key = "sk") { SkeletonRows(3) }
                    rows == null -> item(key = "err") { RowsError(t.catalogDown, t.s.retry, retry) { attempt++ } }
                    rows.isEmpty() -> item(key = "empty") { RowMessage(t.nothingHere) }
                    else -> itemsIndexed(rows, key = { _, r -> r.id }) { i, row ->
                        TitleRow(
                            row, memory,
                            onOpen = open,
                            modifier = Modifier.padding(top = if (i == 0) 0.dp else metrics.rowsGap).riseIn("${type}:${row.id}", cache.appeared),
                        )
                    }
                }
            }
        }
    }
}

/** Raccourcis d'exploration sous le titre des pages Films et Séries (collections, services, calendrier, découverte). */
@Composable
private fun BrowseShortcuts(onGo: (Route) -> Unit) {
    val d = DiscoveryText.current
    val metrics = LocalLsMetrics.current
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(start = metrics.gutter, end = metrics.gutter, bottom = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsChip(d.discover, false, { onGo(Route.Discover) }, icon = LsIcons.Compass)
        LsChip(d.collections, false, { onGo(Route.Collections()) }, icon = LsIcons.Layers)
        LsChip(d.services, false, { onGo(Route.Services) }, icon = LsIcons.Tv)
        LsChip(d.calendar, false, { onGo(Route.Calendar) }, icon = LsIcons.Star)
        LsChip(d.tonight, false, { onGo(Route.Pick()) }, icon = LsIcons.Dice)
    }
}

/** Message sous le titre (`.row-msg`). */
@Composable
fun RowMessage(text: String) {
    LsText(text, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), style = LocalLsType.current.body15, color = LocalLsColors.current.dim)
}

/** Catalogue injoignable : message et « Réessayer ». */
@Composable
fun RowsError(text: String, retryLabel: String, focus: androidx.compose.ui.focus.FocusRequester, onRetry: () -> Unit) {
    val metrics = LocalLsMetrics.current
    androidx.compose.foundation.layout.Column(
        Modifier.padding(horizontal = metrics.gutter),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        LsText(text, style = LocalLsType.current.body15, color = LocalLsColors.current.dim)
        LsButton(retryLabel, onRetry, kind = LsButtonKind.Ghost, focusRequester = focus)
    }
}
