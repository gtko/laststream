package app.laststream.ui.screens.library

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.model.MediaType
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.screens.browse.overlayOf
import app.laststream.ui.screens.browse.subtitleOf
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/**
 * Ma liste (libraryPage.ts) : titre, sous-titre en capitales, filtres Tout / Films / Séries, puis grille d'affiches. Liste
 * vide : encadré explicatif. Suit `library.myList` en direct (un titre ajouté depuis une fiche apparaît au retour).
 */
@Composable
fun MyListScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val list by graph.library.myList.collectAsState()
    var filter by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { runCatching { graph.library.refresh() } }
    val shown = when (filter) {
        1 -> list.filter { it.type == MediaType.Movie }
        2 -> list.filter { it.type == MediaType.Series }
        else -> list
    }
    RestoreFocus(memory) {
        shown.firstOrNull()?.let { memory.requester("list:${it.type}:${it.id}") } ?: memory.requester("filter:0")
    }
    val g = metrics.gutter
    LazyVerticalGrid(
        GridCells.Adaptive(if (metrics.isMobile) 104.dp else 150.dp),
        Modifier.fillMaxSize(),
        state = rememberLazyGridState(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 18.dp else 26.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }, key = "head") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                PageTitle(t.s.myList, cache.appeared, gutter = false)
                LsText(
                    t.myListLead,
                    style = type.eyebrow.copy(fontSize = 13.sp, letterSpacing = 0.06.em),
                    color = colors.muted,
                    uppercase = true,
                )
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    listOf(t.all, t.s.movies, t.s.series).forEachIndexed { i, label ->
                        LsChip(label, filter == i, { filter = i; memory.reset() }, Modifier.focusKey(memory, "filter:$i"))
                    }
                }
            }
        }
        if (shown.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }, key = "empty") {
                val shape = RoundedCornerShape(12.dp)
                Box(
                    Modifier.fillMaxWidth().padding(top = 12.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(horizontal = 24.dp, vertical = 24.dp),
                ) {
                    LsText(t.myListEmpty, style = type.body15, color = colors.muted)
                }
            }
        } else {
            items(shown, key = { "${it.type}:${it.id}" }) {
                PosterCard(
                    it.title, it.posterUrl, { nav.go(Route.Detail(it.type, it.id)) },
                    Modifier.fillMaxWidth().focusKey(memory, "list:${it.type}:${it.id}"),
                    subtitle = subtitleOf(it), overlay = overlayOf(it), width = Dp.Unspecified,
                )
            }
        }
    }
}
