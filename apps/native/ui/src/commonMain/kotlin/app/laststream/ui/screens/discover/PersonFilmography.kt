package app.laststream.ui.screens.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.screens.browse.formatScore

/** Taille d'une page de la filmographie complète (parité `PAGE = 80` dans `person.ts`). */
const val FILMO_PAGE_SIZE = 80
private const val RATING_SORT_MIN_VOTES = 10

/** Ordre de tri de la filmographie complète. */
enum class FilmoSort { Recent, Popular, Rating }

/** Puces de filtre disponibles pour [entries] : Tout, Films, Séries, puis rôles présents dans les crédits. */
fun filmoFilterChips(entries: List<PersonCredit>, en: Boolean): List<Pair<String, String>> {
    val chips = mutableListOf(
        "all" to if (en) "All" else "Tout",
        "movie" to if (en) "Movies" else "Films",
        "tv" to if (en) "Shows" else "Séries",
    )
    val dynamicRoles = listOf(
        "Acteur" to if (en) "Actor" else "Acteur",
        "Réalisateur" to if (en) "Director" else "Réalisateur",
        "Scénario" to if (en) "Writing" else "Scénario",
        "Production" to "Production",
    )
    for ((key, label) in dynamicRoles) {
        if (entries.any { key in it.roles }) chips.add(key to label)
    }
    return chips
}

/** Filtre et trie la filmographie complète (parité `filmoRows` dans `person.ts`). */
fun filterAndSortFilmography(entries: List<PersonCredit>, filter: String, sort: FilmoSort): List<PersonCredit> {
    val filtered = when (filter) {
        "all" -> entries
        "movie" -> entries.filter { it.title.type == MediaType.Movie }
        "tv" -> entries.filter { it.title.type == MediaType.Series }
        else -> entries.filter { filter in it.roles }
    }
    return when (sort) {
        FilmoSort.Popular -> filtered.sortedByDescending { it.popularity }
        FilmoSort.Rating -> filtered.sortedByDescending { if (it.votes >= RATING_SORT_MIN_VOTES) (it.title.rating ?: 0.0) else 0.0 }
        FilmoSort.Recent -> filtered.sortedByDescending { it.date.ifEmpty { "9999" } }
    }
}

/** Libellé du personnage ou des rôles d'un crédit (parité `renderFilmography` dans `person.ts`). */
fun creditRoleLabel(credit: PersonCredit): String =
    if ("Acteur" in credit.roles && !credit.character.isNullOrBlank()) {
        credit.character.orEmpty()
    } else {
        credit.roles.take(2).joinToString(", ")
    }

/** Section « Filmographie complète » (`.pp-film`) : filtres, tris, lignes cliquables et pagination « Voir plus ». */
internal fun LazyListScope.personFilmographySection(
    entries: List<PersonCredit>,
    filter: String,
    sort: FilmoSort,
    limit: Int,
    onFilter: (String) -> Unit,
    onSort: (FilmoSort) -> Unit,
    onShowMore: () -> Unit,
    onOpenCredit: (PersonCredit) -> Unit,
) {
    if (entries.isEmpty()) return
    val filtered = filterAndSortFilmography(entries, filter, sort)
    val visible = filtered.take(limit)
    item(key = "filmo:header") {
        FilmographyHeader(entries, filter, sort, onFilter, onSort)
    }
    if (visible.isEmpty()) {
        item(key = "filmo:empty") {
            val en = ExploreText.current.en
            InfoBox(
                if (en) "No credits in this filter." else "Aucun crédit dans ce filtre.",
                Modifier.padding(horizontal = LocalLsMetrics.current.gutter),
            )
        }
        return
    }
    items(visible, key = { "filmo:${it.title.type}:${it.title.id}" }) { credit ->
        FilmographyRow(credit, onClick = { onOpenCredit(credit) })
    }
    if (filtered.size > limit) {
        item(key = "filmo:more") {
            val en = ExploreText.current.en
            Box(Modifier.fillMaxWidth().padding(horizontal = LocalLsMetrics.current.gutter, vertical = 12.dp)) {
                LsButton(
                    if (en) "Show more" else "Voir plus",
                    onShowMore,
                    kind = LsButtonKind.Ghost,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilmographyHeader(
    entries: List<PersonCredit>,
    filter: String,
    sort: FilmoSort,
    onFilter: (String) -> Unit,
    onSort: (FilmoSort) -> Unit,
) {
    val en = ExploreText.current.en
    val metrics = LocalLsMetrics.current
    Column(
        Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        SectionTitle(if (en) "Full filmography" else "Filmographie complète")
        FilmographyFilterChips(filmoFilterChips(entries, en), filter, onFilter)
        FilmographySortChips(en, sort, onSort)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilmographyFilterChips(chips: List<Pair<String, String>>, filter: String, onFilter: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((key, label) in chips) LsChip(label, filter == key, { onFilter(key) })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilmographySortChips(en: Boolean, sort: FilmoSort, onSort: (FilmoSort) -> Unit) {
    val sorts = listOf(
        FilmoSort.Recent to if (en) "Recent" else "Récent",
        FilmoSort.Popular to if (en) "Popular" else "Populaire",
        FilmoSort.Rating to if (en) "Rating" else "Note",
    )
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((key, label) in sorts) LsChip(label, sort == key, { onSort(key) })
    }
}

private fun filmoMediaLabel(type: MediaType, en: Boolean): String = when {
    type == MediaType.Series && en -> "Series"
    type == MediaType.Series -> "Série"
    en -> "Movie"
    else -> "Film"
}

@Composable
private fun FilmographyRow(credit: PersonCredit, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val interaction = rememberLsInteraction()
    val rowBg = if (interaction.state.active) colors.surface else Color.Transparent
    val shape = RoundedCornerShape(10.dp)
    Column(Modifier.fillMaxWidth().padding(horizontal = metrics.gutter)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(rowBg)
                .lsClickable(interaction, onClick, label = credit.title.title)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FilmographyRowCells(credit)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line))
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.FilmographyRowCells(credit: PersonCredit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val mobile = LocalLsMetrics.current.isMobile
    val ratingText = credit.title.rating?.takeIf { it > 0.0 }?.let { "★ ${formatScore(it)}" }.orEmpty()
    LsText(
        credit.year?.toString() ?: "—",
        Modifier.width(if (mobile) 44.dp else 54.dp),
        style = type.bodySmall.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold),
        color = colors.dim,
        maxLines = 1,
    )
    LsImage(
        credit.title.posterUrl,
        null,
        Modifier.size(width = 36.dp, height = 54.dp).clip(RoundedCornerShape(6.dp)).background(colors.surface),
    )
    Column(Modifier.weight(1.4f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(credit.title.title, style = type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
        LsText(filmoMediaLabel(credit.title.type, ExploreText.current.en), style = type.bodySmall.copy(fontSize = 12.sp, fontStyle = FontStyle.Italic), color = colors.dim, maxLines = 1)
    }
    if (!mobile) {
        LsText(creditRoleLabel(credit), Modifier.weight(1f), style = type.bodySmall.copy(fontSize = 14.sp), color = colors.muted, maxLines = 1)
    }
    LsText(ratingText, Modifier.width(if (mobile) 54.dp else 66.dp), style = type.bodySmall.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.soft, align = TextAlign.End, maxLines = 1)
}
