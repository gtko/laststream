package app.laststream.ui.screens.discover

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.Collections
import app.laststream.core.model.Discover
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/** Choix « Explorer à ta façon » gardés le temps de la session (retour sur la page). */
object DiscoverSelection {
    var query by mutableStateOf(DiscoverQuery())
}

/**
 * Découvrir (web : discover.ts) : sélections (catégories de collections), puis « Explorer à ta façon » — type, genre,
 * décennie, pays, note, service, tri — et la grille des résultats, page par page.
 */
@Composable
fun DiscoverScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    val q = DiscoverSelection.query
    val services = rememberLoad(Unit) { runCatching { graph.discovery.services() }.getOrDefault(emptyList()) }
    val paged = rememberPaged(q) { graph.discovery.discover(q, it) }
    RestoreFocus(memory) { memory.requester("discover:pick") }
    GridPage {
        fullLine("head") {
            PageHead(DiscoveryText.current.discover, eyebrow = text.discoverEyebrow) {
                LsButton(text.noIdea, { nav.go(Route.Pick()) }, Modifier.focusKey(memory, "discover:pick"), icon = LsIcons.Dice)
                LsButton(ExploreText.current.allCollections, { nav.go(Route.Collections()) }, kind = LsButtonKind.Ghost, icon = LsIcons.Grid)
            }
        }
        fullLine("selections") { Selections() }
        fullLine("filters") { DiscoverFilters(q, services.value.orEmpty()) { DiscoverSelection.query = it } }
        posterItems(paged.items, memory, "discover")
        pagedFooter(paged, text.folderEmpty)
    }
}

/** Sélections : une tuile par catégorie de collections. */
@Composable
private fun Selections() {
    val nav = LocalNavigator.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionTitle(ExploreText.current.selections)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Collections.catalog.forEach { c ->
                NamedTile(c.title, { nav.go(Route.Collections(c.id)) }, imageUrl = c.folders.firstNotNullOfOrNull { it.cover }, width = 260.dp)
            }
        }
    }
}

/** Filtres en pastilles (`.disc-filters`). */
@Composable
fun DiscoverFilters(q: DiscoverQuery, services: List<StreamingService>, onChange: (DiscoverQuery) -> Unit) {
    val text = ExploreText.current
    val d = DiscoveryText.current
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SectionTitle(text.freeExplore)
        FilterLine(null) {
            LsChip(d.films, q.media == MediaType.Movie, { onChange(q.copy(media = MediaType.Movie, genre = null)) })
            LsChip(d.seriesLabel, q.media == MediaType.Series, { onChange(q.copy(media = MediaType.Series, genre = null)) })
        }
        FilterLine(text.genre) {
            LsChip(text.all, q.genre == null, { onChange(q.copy(genre = null)) })
            Discover.genresFor(q.media).forEach { (k, id) -> LsChip(text.genreLabel(k), q.genre == id, { onChange(q.copy(genre = id)) }) }
        }
        FilterLine(text.decade) {
            LsChip(text.allF, q.decade == null, { onChange(q.copy(decade = null)) })
            Discover.DECADES.forEach { k -> LsChip(text.decadeLabel(k), q.decade == k, { onChange(q.copy(decade = k)) }) }
        }
        FilterLine(text.country) {
            LsChip(text.all, q.country == null, { onChange(q.copy(country = null)) })
            Discover.COUNTRIES.forEach { c -> LsChip(text.countryLabel(c), q.country == c, { onChange(q.copy(country = c)) }) }
        }
        FilterLine(text.minRating) {
            LsChip(text.allF, q.minRating == null, { onChange(q.copy(minRating = null)) })
            Discover.RATINGS.forEach { r -> LsChip(text.ratingLabel(r), q.minRating == r, { onChange(q.copy(minRating = r)) }) }
        }
        if (services.isNotEmpty()) FilterLine(text.service) {
            LsChip(text.all, q.providers == null, { onChange(q.copy(providers = null)) })
            services.forEach { s -> val ids = s.ids.joinToString("|"); LsChip(s.name, q.providers == ids, { onChange(q.copy(providers = ids)) }) }
        }
        FilterLine(text.sortBy) {
            Discover.SORTS.forEach { k -> LsChip(text.sortLabel(k), q.sort == k, { onChange(q.copy(sort = k)) }) }
        }
    }
}

@Composable
private fun FilterLine(label: String?, pills: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (label != null) LsText(label, style = LocalLsType.current.eyebrow, color = LocalLsColors.current.muted, uppercase = true)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) { pills() }
    }
}
