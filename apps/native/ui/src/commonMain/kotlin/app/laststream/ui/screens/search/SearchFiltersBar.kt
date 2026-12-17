package app.laststream.ui.screens.search

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Discover
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText

/**
 * Barre de filtres avancés pour la recherche : onglets de catégorie avec compteurs
 * (`Tout 39+`, `Films 5+`, `Séries 10+`, `Personnalités 24+`), bouton `Filtres`, puis panneau
 * dépliable (Tri, Genre, Décennie, Note min, Service).
 */
@Composable
internal fun SearchFiltersBar(
    filters: SearchFilters,
    services: List<StreamingService>,
    onChange: (SearchFilters) -> Unit,
    modifier: Modifier = Modifier,
    counts: Map<SearchMediaFilter, Int>? = null,
    hasMoreCounts: Boolean = false,
) {
    val french = Strings.current.code != "en"
    var expanded by remember { mutableStateOf(false) }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        MediaAndToggleRow(
            filters = filters,
            counts = counts,
            hasMoreCounts = hasMoreCounts,
            expanded = expanded,
            french = french,
            onMedia = { onChange(filters.copy(media = it, genre = null)) },
            onToggleExpanded = { expanded = !expanded },
            onReset = { onChange(SearchFilters()) },
        )
        if (expanded) {
            AdvancedFiltersPanel(filters = filters, services = services, french = french, onChange = onChange)
        }
    }
}

@Composable
private fun MediaAndToggleRow(
    filters: SearchFilters,
    counts: Map<SearchMediaFilter, Int>?,
    hasMoreCounts: Boolean,
    expanded: Boolean,
    french: Boolean,
    onMedia: (SearchMediaFilter) -> Unit,
    onToggleExpanded: () -> Unit,
    onReset: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (m in SearchMediaFilter.entries) {
            val badge = counts?.get(m)?.let { SearchParityModel.formatCount(it, hasMoreCounts) }
            LsChip(
                text = SearchExploreModel.mediaLabel(m, french),
                selected = filters.media == m,
                onClick = { onMedia(m) },
                count = badge,
            )
        }
        val extraCount = listOf(
            filters.genre != null,
            filters.decade != null,
            filters.minRating != null,
            filters.serviceSlug != null,
            filters.sort != SearchSort.Relevance,
        ).count { it }
        LsChip(
            text = if (french) "Filtres" else "Filters",
            selected = expanded || extraCount > 0,
            onClick = onToggleExpanded,
            count = extraCount.takeIf { it > 0 }?.toString(),
        )
        if (filters.hasActiveFilters) {
            LsButton(
                text = if (french) "Réinitialiser" else "Reset",
                onClick = onReset,
                kind = LsButtonKind.Ghost,
                size = LsButtonSize.Small,
            )
        }
    }
}

@Composable
private fun SortRow(filters: SearchFilters, french: Boolean, onSort: (SearchSort) -> Unit) {
    FilterChipRow(label = if (french) "Trier :" else "Sort:") {
        for (s in SearchSort.entries) {
            LsChip(
                text = SearchExploreModel.sortLabel(s, french),
                selected = filters.sort == s,
                onClick = { onSort(s) },
            )
        }
    }
}

private fun <T> toggleValue(current: T?, picked: T): T? = if (current == picked) null else picked

@Composable
private fun AdvancedFiltersPanel(
    filters: SearchFilters,
    services: List<StreamingService>,
    french: Boolean,
    onChange: (SearchFilters) -> Unit,
) {
    val mediaType = if (filters.media == SearchMediaFilter.Series) MediaType.Series else MediaType.Movie
    val genres = remember(mediaType) { Discover.genresFor(mediaType) }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SortRow(filters = filters, french = french, onSort = { onChange(filters.copy(sort = it)) })
        GenreFilterRow(genres, filters.genre, french) { onChange(filters.copy(genre = toggleValue(filters.genre, it))) }
        DecadeFilterRow(filters.decade, french) { onChange(filters.copy(decade = toggleValue(filters.decade, it))) }
        RatingFilterRow(filters.minRating, french) { onChange(filters.copy(minRating = toggleValue(filters.minRating, it))) }
        if (services.isNotEmpty()) {
            ServiceFilterRow(services, filters.serviceSlug, french) {
                onChange(filters.copy(serviceSlug = toggleValue(filters.serviceSlug, it)))
            }
        }
    }
}

@Composable
private fun GenreFilterRow(genres: List<Pair<String, Int>>, selected: Int?, french: Boolean, onPick: (Int) -> Unit) {
    FilterChipRow(label = "Genre") {
        for ((key, id) in genres) {
            LsChip(text = SearchExploreModel.genreLabel(key, french), selected = selected == id, onClick = { onPick(id) })
        }
    }
}

@Composable
private fun DecadeFilterRow(selected: String?, french: Boolean, onPick: (String) -> Unit) {
    FilterChipRow(label = if (french) "Décennie" else "Decade") {
        for (d in Discover.DECADES) {
            LsChip(text = SearchExploreModel.decadeLabel(d, french), selected = selected == d, onClick = { onPick(d) })
        }
    }
}

@Composable
private fun RatingFilterRow(selected: Int?, french: Boolean, onPick: (Int) -> Unit) {
    FilterChipRow(label = if (french) "Note min" else "Min rating") {
        for (r in Discover.RATINGS) {
            LsChip(text = "$r+ ★", selected = selected == r, onClick = { onPick(r) })
        }
    }
}

@Composable
private fun ServiceFilterRow(services: List<StreamingService>, selected: String?, french: Boolean, onPick: (String) -> Unit) {
    FilterChipRow(label = if (french) "Service" else "Service") {
        for (svc in services) {
            LsChip(text = svc.name, selected = selected == svc.slug, onClick = { onPick(svc.slug) })
        }
    }
}

@Composable
private fun FilterChipRow(label: String, content: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsText(label, Modifier.padding(end = 2.dp), style = Ls.type.cardMeta, color = Ls.colors.dim)
        content()
    }
}
