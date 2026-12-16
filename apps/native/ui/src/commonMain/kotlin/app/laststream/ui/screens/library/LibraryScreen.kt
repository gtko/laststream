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
import androidx.compose.ui.Alignment
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.rememberToastState
import kotlinx.coroutines.CancellationException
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
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsTabs
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LibraryTab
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
    val memory = rememberFocusMemory()
    val scope = rememberCoroutineScope()
    val toast = rememberToastState()
    var reload by remember { mutableIntStateOf(0) }
    var limit by remember(tab) { mutableIntStateOf(WATCHED_PAGE) }
    val load = rememberTabLoad(tab, reload, limit)
    val actions = GridActions(
        onTab = { nav.go(Route.Library(LibraryTab.entries[it])) },
        onRetry = { reload++ },
        onOpen = { title -> nav.go(Route.Detail(title.type, title.id)) },
        onAction = { title -> scope.launch { try { runAction(graph, tab, title, toast) } finally { reload++ } } },
        onMore = { limit += WATCHED_PAGE },
    )
    Box(Modifier.fillMaxSize()) {
        // Les données d'un autre onglet ne s'affichent jamais : tant que celui-ci n'est pas chargé, rien n'est montré.
        LibraryGrid(tab, load.data?.takeIf { it.tab == tab }, load.failed, memory, actions)
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

/** Gestes de la grille : changer d'onglet, réessayer, ouvrir un titre, l'action de l'onglet, « Afficher plus ». */
private class GridActions(
    val onTab: (Int) -> Unit,
    val onRetry: () -> Unit,
    val onOpen: (TitleSummary) -> Unit,
    val onAction: (TitleSummary) -> Unit,
    val onMore: () -> Unit,
)

/** En-tête (titre, onglets), erreur ou état vide, grille d'affiches et « Afficher plus ». */
@Composable
private fun LibraryGrid(tab: LibraryTab, data: TabRows?, failed: Boolean, memory: FocusMemory, actions: GridActions) {
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val rows = data?.titles.orEmpty()
    val g = metrics.gutter
    LazyVerticalGrid(
        GridCells.Adaptive(if (metrics.isMobile) 104.dp else 150.dp),
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 18.dp else 26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "head") { LibraryHead(tab, actions.onTab) }
        if (failed) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "error") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    EmptyBox(tx("Chargement impossible.", "Could not load."))
                    LsChip(tx("Réessayer", "Retry"), false, actions.onRetry, Modifier.focusKey(memory, "retry"))
                }
            }
        }
        val showEmpty = rows.isEmpty() && data != null && !failed
        if (showEmpty) item(span = { GridItemSpan(maxLineSpan) }, key = "empty") { EmptyBox(emptyLabel(tab)) }
        items(rows, key = { "${it.type}:${it.id}" }) { title ->
            LibraryCell(title, actionLabel(tab), memory, { actions.onOpen(title) }, { actions.onAction(title) })
        }
        if (rows.isNotEmpty() && data?.hasMore == true) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "more") {
                LsChip(tx("Afficher plus", "Show more"), false, actions.onMore, Modifier.focusKey(memory, "more"))
            }
        }
    }
}

@Composable
private fun LibraryHead(tab: LibraryTab, onTab: (Int) -> Unit) {
    val cache = LocalCatalogCache.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PageTitle(tx("Bibliothèque", "Library"), cache.appeared, gutter = false)
        LsTabs(
            tabs = LibraryTab.entries.map { tabLabel(it) },
            selected = tab.ordinal,
            onSelect = onTab,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
}

/** Données d'un onglet et dernier échec de chargement. */
private class TabLoad {
    var data by mutableStateOf<TabRows?>(null)
    var failed by mutableStateOf(false)
}

/** Relit l'onglet quand il change, après une action (`reload`) ou pour « Afficher plus » (`limit`) ; une panne n'est pas une liste vide. */
@Composable
private fun rememberTabLoad(tab: LibraryTab, reload: Int, limit: Int): TabLoad {
    val graph = LocalAppGraph.current
    val load = remember { TabLoad() }
    LaunchedEffect(tab, reload, limit) {
        val previous = load.data?.takeIf { it.tab == tab }
        load.failed = false
        try {
            load.data = if (tab == LibraryTab.Watched && previous != null) {
                extendWatched(graph.watched, graph.catalog, previous, limit)
            } else {
                loadTab(graph, tab, limit)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            load.failed = true
        }
    }
    return load
}

/** Applique l'action d'un titre ; un échec prévient par une notification (l'annulation est relancée). */
internal suspend fun runAction(graph: AppGraph, tab: LibraryTab, title: TitleSummary, toast: LsToastState) {
    try {
        applyAction(graph, tab, title)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        toast.show(tx("Action impossible, réessaie.", "Could not do that, try again."))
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

