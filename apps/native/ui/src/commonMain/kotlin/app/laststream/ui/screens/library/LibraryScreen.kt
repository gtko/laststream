package app.laststream.ui.screens.library

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.WatchedRepository
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsTabs
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.screens.browse.overlayOf
import app.laststream.ui.screens.browse.subtitleOf
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/**
 * Bibliothèque du profil : onglets « À regarder plus tard », « Ma bibliothèque », « Vus », « Masqués » (LsTabs), grille
 * d'affiches, état vide par onglet. Un clic ouvre la fiche ; « Retirer » ou « Démasquer » sort le titre de l'onglet
 * (« Vus » n'a pas d'action, il se charge par pages). La liste est relue après chaque action.
 */
@Composable
fun LibraryScreen(tab: LibraryTab) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val scope = rememberCoroutineScope()
    var reload by remember { mutableIntStateOf(0) }
    var limit by remember(tab) { mutableIntStateOf(WATCHED_PAGE) }
    var data by remember { mutableStateOf(TabRows(emptyList())) }
    LaunchedEffect(tab, reload, limit) {
        data = runCatching { loadTab(graph.watched, graph.catalog, tab, limit) }.getOrDefault(TabRows(emptyList()))
    }
    val rows = data.titles
    val g = metrics.gutter
    LazyVerticalGrid(
        GridCells.Adaptive(if (metrics.isMobile) 104.dp else 150.dp),
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 18.dp else 26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                PageTitle(tx("Bibliothèque", "Library"), cache.appeared, gutter = false)
                LsTabs(
                    tabs = LibraryTab.entries.map { tabLabel(it) },
                    selected = tab.ordinal,
                    onSelect = { nav.go(Route.Library(LibraryTab.entries[it])) },
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
        if (rows.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "empty") { EmptyBox(emptyLabel(tab)) }
        } else {
            items(rows, key = { "${it.type}:${it.id}" }) { title ->
                LibraryCell(
                    title = title,
                    action = actionLabel(tab),
                    memory = memory,
                    onOpen = { nav.go(Route.Detail(title.type, title.id)) },
                    onAction = { scope.launch { applyAction(graph.watched, tab, title); reload++ } },
                )
            }
            if (data.hasMore) {
                item(span = { GridItemSpan(maxLineSpan) }, key = "more") {
                    LsChip(tx("Afficher plus", "Show more"), false, { limit += WATCHED_PAGE }, Modifier.focusKey(memory, "more"))
                }
            }
        }
    }
}

@Composable
private fun LibraryCell(
    title: TitleSummary,
    action: String?,
    memory: FocusMemory,
    onOpen: () -> Unit,
    onAction: () -> Unit,
) {
    val key = "${title.type}:${title.id}"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PosterCard(
            title.title, title.posterUrl, onOpen,
            Modifier.fillMaxWidth().focusKey(memory, "item:$key"),
            subtitle = subtitleOf(title), overlay = overlayOf(title), width = Dp.Unspecified,
        )
        if (action != null) LsChip(action, false, onAction, Modifier.fillMaxWidth().focusKey(memory, "act:$key"))
    }
}

@Composable
private fun EmptyBox(text: String) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(12.dp)
    Box(
        Modifier.fillMaxWidth().padding(top = 12.dp).clip(shape).background(colors.surface)
            .border(1.dp, colors.line, shape).padding(horizontal = 24.dp, vertical = 24.dp),
    ) {
        LsText(text, style = type.body15, color = colors.muted)
    }
}

/** Libellés en français, en anglais si l'interface est en anglais. */
internal fun tx(fr: String, en: String): String = if (Strings.current.code == "en") en else fr

internal fun tabLabel(tab: LibraryTab): String = when (tab) {
    LibraryTab.WatchLater -> tx("À regarder plus tard", "Watch later")
    LibraryTab.Library -> tx("Ma bibliothèque", "My library")
    LibraryTab.Watched -> tx("Vus", "Watched")
    LibraryTab.Hidden -> tx("Masqués", "Hidden")
}

internal fun emptyLabel(tab: LibraryTab): String = when (tab) {
    LibraryTab.WatchLater -> tx("Aucun titre à voir plus tard", "Nothing to watch later")
    LibraryTab.Library -> tx("Votre bibliothèque est vide", "Your library is empty")
    LibraryTab.Watched -> tx("Aucun titre vu pour l'instant", "Nothing watched yet")
    LibraryTab.Hidden -> tx("Aucun titre masqué", "No hidden titles")
}

internal fun actionLabel(tab: LibraryTab): String? = when (tab) {
    LibraryTab.WatchLater, LibraryTab.Library -> tx("Retirer", "Remove")
    LibraryTab.Hidden -> tx("Démasquer", "Unhide")
    LibraryTab.Watched -> null
}

