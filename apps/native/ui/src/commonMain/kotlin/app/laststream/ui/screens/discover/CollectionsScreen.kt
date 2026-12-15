package app.laststream.ui.screens.discover

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/**
 * Collections (web : collections.ts) : catégories en pastilles, recherche, et tuiles des dossiers (couverture et nom).
 * [category] ouvre directement une catégorie (sélection de Découvrir).
 */
@Composable
fun CollectionsScreen(category: String? = null) {
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    var selected by rememberSaveable(category) { androidx.compose.runtime.mutableStateOf(category) }
    val query = rememberTextFieldState()
    val shown = remember(selected, query.text.toString()) { Collections.search(Collections.catalog, selected, query.text.toString()) }
    RestoreFocus(memory) { memory.requester("coll:cat:${selected ?: "all"}") }
    GridPage(cell = if (LocalLsMetrics.current.isMobile) 160.dp else 280.dp) {
        fullLine("head") {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                PageHead(DiscoveryText.current.collections, lead = text.collectionsCredit)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LsChip(text.allF, selected == null, { selected = null }, Modifier.focusKey(memory, "coll:cat:all"))
                    Collections.catalog.forEach { c -> LsChip(c.title, selected == c.id, { selected = c.id }, Modifier.focusKey(memory, "coll:cat:${c.id}")) }
                }
                if (!LocalLsMetrics.current.isTv) LsSearchField(query, Modifier.widthIn(max = 480.dp).fillMaxWidth(), placeholder = text.searchCollections)
            }
        }
        if (shown.isEmpty()) fullLine("empty") { InfoBox(text.noCollection) }
        shown.forEach { c ->
            if (selected == null) fullLine("cat:${c.id}") { LsText(c.title, style = LocalLsType.current.rowTitle, color = LocalLsColors.current.text) }
            items(c.folders, key = { "folder:${c.id}:${it.id}" }) { f -> FolderTile(f, memory) }
        }
    }
}

@Composable
private fun FolderTile(f: CollectionFolder, memory: FocusMemory) {
    val nav = LocalNavigator.current
    NamedTile(f.title, { nav.go(Route.Folder(f.id)) }, Modifier.fillMaxWidth().focusKey(memory, "folder:${f.id}"), imageUrl = f.cover)
}

/** Un dossier de collection (web : collectionFolder.ts) : ses titres en grille, sources alternées, page par page. */
@Composable
fun FolderScreen(id: String) {
    val graph = LocalAppGraph.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    val folder = remember(id) { Collections.folder(id) }
    val paged = rememberPaged(id) { page -> folder?.let { graph.discovery.folderTitles(it, page) }.orEmpty() }
    RestoreFocus(memory, paged.items.isNotEmpty()) { paged.items.firstOrNull()?.let { memory.requester("folder:${it.type}:${it.id}") } }
    GridPage {
        fullLine("head") {
            val cat = folder?.let { f -> Collections.catalog.firstOrNull { it.id == f.categoryId }?.title }
            PageHead(folder?.title ?: DiscoveryText.current.collections, eyebrow = cat)
        }
        posterItems(paged.items, memory, "folder")
        pagedFooter(paged, text.folderEmpty)
    }
}
