package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsChip
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/** Couleur « #RRGGBB » d'un service (gris si illisible). */
fun hexColor(hex: String): Color {
    val v = hex.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16) ?: return Color(0xFF2A2735)
    return Color(0xFF000000 or v)
}

/** Services de streaming (web : services.ts) : une tuile aux couleurs de chaque service disponible dans la région. */
@Composable
fun ServicesScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val memory = rememberFocusMemory()
    val load = rememberLoad(Unit) { graph.discovery.services() }
    val list = load.value.orEmpty()
    RestoreFocus(memory, list.isNotEmpty()) { list.firstOrNull()?.let { memory.requester("svc:${it.slug}") } }
    GridPage(cell = if (LocalLsMetrics.current.isMobile) 160.dp else 260.dp) {
        fullLine("head") { PageHead(DiscoveryText.current.services, lead = ExploreText.current.servicesLead) }
        if (load.error != null) fullLine("error") { LoadGate(load, ExploreText.current.folderEmpty) {} }
        items(list, key = { "svc:${it.slug}" }) { s ->
            NamedTile(s.name, { nav.go(Route.Service(s.slug)) }, Modifier.fillMaxWidth().focusKey(memory, "svc:${s.slug}"), tint = hexColor(s.color))
        }
    }
}

/** Page d'un service (web : services.ts, page service) : Films / Séries, puis ses rangées (top, nouveautés, genres). */
@Composable
fun ServiceScreen(slug: String) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val d = DiscoveryText.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    var series by rememberSaveable(slug) { androidx.compose.runtime.mutableStateOf(false) }
    val media = if (series) MediaType.Series else MediaType.Movie
    val svc = rememberLoad(slug) { listOfNotNull(graph.discovery.services().firstOrNull { it.slug == slug }) }
    val rows = rememberLoad(slug, media) { graph.discovery.serviceRows(slug, media) }
    RestoreFocus(memory) { memory.requester("svc:tab:0") }
    PageColumn {
        item(key = "head") {
            val s: StreamingService? = svc.value?.firstOrNull()
            PageHead(s?.name ?: slug, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), eyebrow = d.services) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LsChip(d.films, !series, { series = false }, Modifier.focusKey(memory, "svc:tab:0"))
                    LsChip(d.seriesLabel, series, { series = true }, Modifier.focusKey(memory, "svc:tab:1"))
                }
            }
        }
        item(key = "rows:$series") {
            LoadGate(rows, text.folderEmpty) { list -> if (list.isEmpty()) InfoBox(text.folderEmpty, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
        }
        rows.value.orEmpty().forEach { row ->
            item(key = "row:$series:${row.id}") {
                TitleRow(row.copy(title = text.serviceRow(row.id)), memory, { nav.go(Route.Detail(it.type, it.id)) })
            }
        }
    }
}
