package app.laststream.ui.screens.insights

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.Discover
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.TasteMap
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsChip
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.DiscoverSelection
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.LoadGate
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.SectionTitle
import app.laststream.ui.screens.discover.rememberLoad

/** Requête Découvrir d'un genre de la carte (les mieux notés du genre), null si le genre n'a pas d'équivalent. */
fun tasteQuery(key: String): DiscoverQuery? = Discover.GENRES.firstOrNull { it.key == key }?.let { DiscoverQuery(genre = it.movie, sort = "rating") }

/**
 * Carte du goût (web : taste.ts) : ce que tu aimes (part de chaque genre), ce que tu évites, et des genres voisins à
 * explorer ; un genre ouvre Découvrir sur ses titres les mieux notés.
 */
@Composable
fun TasteScreen() {
    val graph = LocalAppGraph.current
    val text = InsightsText.current
    val load = rememberLoad(Unit) { loadTaste(graph.discovery, graph.library.myList.value) }
    PageColumn {
        item(key = "head") { PageHead(DiscoveryText.current.taste, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), lead = text.tasteLead) }
        item(key = "map") {
            LoadGate(load, text.tasteEmpty) { m ->
                if (m.titles == 0) InfoBox(text.tasteEmpty, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) else TasteBody(m)
            }
        }
    }
}

@Composable
private fun TasteBody(m: TasteMap) {
    val text = InsightsText.current
    val explore = ExploreText.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val open = { key: String -> tasteQuery(key)?.let { DiscoverSelection.query = it; nav.go(Route.Discover) }; Unit }
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            SectionTitle(text.liked)
            HBars(m.liked.map { explore.genreLabel(it.key) to (it.share * 100).toInt() }) { "$it %" }
        }
        if (m.avoided.isNotEmpty()) GenrePills(text.avoided, m.avoided.map { it.key to explore.genreLabel(it.key) }, open)
        if (m.nearby.isNotEmpty()) GenrePills(text.nearby, m.nearby.map { it.key to explore.genreLabel(it.key) + " · " + text.near(explore.genreLabel(it.from)) }, open)
    }
}

@Composable
private fun GenrePills(title: String, items: List<Pair<String, String>>, onOpen: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionTitle(title)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items.forEach { (key, label) -> LsChip(label, false, { onOpen(key) }) }
        }
    }
}
