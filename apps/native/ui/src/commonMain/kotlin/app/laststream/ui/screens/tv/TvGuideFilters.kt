package app.laststream.ui.screens.tv

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.i18n.TvTexts
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvRank
import app.laststream.core.model.TvText
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring

/** Filtre « Favoris » du guide (lien « Gérer » de la rangée des favoris). */
internal const val FAV = "#fav"
internal const val ALL = ""
internal const val TNT = "#tnt"

/** Filtres combinés du guide TV (`tv.ts` `filtersHTML`). */
internal data class GuideFilterState(
    val country: String = "",
    val language: String = "",
    val category: String = ALL,
    val source: String = "",
    val query: String = "",
    val reliable: Boolean = true,
)

/** Entrée de la barre latérale des catégories du guide TV. */
internal data class GuideSidebarEntry(val id: String, val label: String, val count: Int)

/** Filtres historiques du guide (compatibilité tests). */
internal fun guideFilters(channels: List<TvChannel>): List<String> =
    listOf(ALL, FAV, TNT) + channels.filter { it.num == null }.map { it.source }.filter { it.isNotBlank() }.distinct()

/** Filtrage historique simple du guide (compatibilité tests). */
internal fun applyGuideFilter(channels: List<TvChannel>, filter: String, favorites: List<TvChannel> = emptyList()): List<TvChannel> {
    val list = when (filter) {
        ALL -> channels
        FAV -> channels.associateBy { it.id }.let { byId -> favorites.map { byId[it.id] ?: it } }
        TNT -> channels.filter { it.num != null }
        else -> channels.filter { it.source == filter && it.num == null }
    }
    return TvFavorites.favoritesFirst(list, favorites)
}

/** Applique tous les filtres du guide (pays, langue, source, recherche, fiable, catégorie), favoris en tête. */
internal fun filterGuideChannels(
    channels: List<TvChannel>,
    state: GuideFilterState,
    favorites: List<TvChannel> = emptyList(),
): List<TvChannel> {
    val q = TvText.fold(state.query)
    val base = when (state.category) {
        FAV -> channels.associateBy { it.id }.let { byId -> favorites.map { byId[it.id] ?: it } }
        TNT -> channels.filter { it.num != null }
        ALL -> channels
        else -> channels.filter { it.category.equals(state.category, ignoreCase = true) }
    }
    val filtered = base.filter { ch ->
        (state.country.isEmpty() || ch.country.isEmpty() || ch.country.equals(state.country, ignoreCase = true)) &&
            (state.language.isEmpty() || ch.languages.isEmpty() || ch.languages.any { it.equals(state.language, ignoreCase = true) }) &&
            (state.source.isEmpty() || ch.source.equals(state.source, ignoreCase = true)) &&
            (!state.reliable || !ch.unreliable) &&
            (q.isEmpty() || TvText.fold(ch.name).contains(q))
    }
    return TvFavorites.favoritesFirst(filtered, favorites)
}

/** Catégories de la colonne latérale gauche avec leurs compteurs (`tv.ts` `catsHTML`). */
internal fun guideSidebarEntries(
    channels: List<TvChannel>,
    favorites: List<TvChannel>,
    state: GuideFilterState,
    t: TvTexts,
): List<GuideSidebarEntry> {
    val base = filterGuideChannels(channels, state.copy(category = ALL), favorites)
    val favCount = filterGuideChannels(channels, state.copy(category = FAV), favorites).size
    val tntCount = base.count { it.num != null }
    val cats = base.map { it.category.trim() }.filter { it.isNotEmpty() }
        .groupingBy { it }.eachCount()
        .entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
        .map { GuideSidebarEntry(it.key, it.key, it.value) }
    return buildList {
        add(GuideSidebarEntry(ALL, t.allChannels, base.size))
        add(GuideSidebarEntry(FAV, t.favorites, favCount))
        if (tntCount > 0) add(GuideSidebarEntry(TNT, t.freeChannels, tntCount))
        addAll(cats)
    }
}

/** Barre de filtres du guide TV (`tv.ts` `filtersHTML`) : Pays, Langue, Catégorie, Source, Recherche, Fiable. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GuideFilterBar(
    channels: List<TvChannel>,
    state: GuideFilterState,
    onChange: (GuideFilterState) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    val countries = channels.map { it.country.uppercase() }.filter { it.isNotBlank() }.distinct().sorted()
    val languages = channels.flatMap { it.languages }.map { it.lowercase() }.filter { it.isNotBlank() }.distinct().sorted()
    val categories = channels.map { it.category.trim() }.filter { it.isNotEmpty() }.distinct().sorted()
    val sources = channels.map { it.source }.filter { it.isNotBlank() }.distinct()
    val shape = RoundedCornerShape(14.dp)
    FlowRow(
        modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        FilterCycleField(t.filterCountry, state.country.ifEmpty { t.allCountries }, state.country.isNotEmpty()) {
            onChange(state.copy(country = cycleOption(countries, state.country)))
        }
        FilterCycleField(t.filterLanguage, state.language.uppercase().ifEmpty { t.allLanguages }, state.language.isNotEmpty()) {
            onChange(state.copy(language = cycleOption(languages, state.language)))
        }
        FilterCycleField(t.filterCategory, categoryLabel(state.category, t), state.category != ALL) {
            onChange(state.copy(category = cycleOption(categories, state.category)))
        }
        GuideSourceFilter(sources, state.source) { onChange(state.copy(source = it)) }
        GuideSearchInput(state.query, t.filterSearch, t.filterSearchPlaceholder) { onChange(state.copy(query = it)) }
        FilterPill((if (state.reliable) "✓ " else "") + t.filterReliable, state.reliable) {
            onChange(state.copy(reliable = !state.reliable))
        }
    }
}

private fun categoryLabel(category: String, t: TvTexts): String = when (category) {
    ALL -> t.allCategories
    FAV -> t.favorites
    TNT -> t.freeChannels
    else -> category
}

@Composable
private fun GuideSourceFilter(sources: List<String>, selected: String, onSelect: (String) -> Unit) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    if (sources.size <= 4) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LsText(t.filterSource, style = LocalLsType.current.cardMeta, color = colors.dim, maxLines = 1)
            FilterPill(t.allSources, selected.isEmpty()) { onSelect("") }
            sources.forEach { src ->
                FilterPill(TvRank.sourceLabel(src), selected == src) { onSelect(if (selected == src) "" else src) }
            }
        }
    } else {
        FilterCycleField(
            label = t.filterSource,
            value = if (selected.isEmpty()) t.allSources else TvRank.sourceLabel(selected),
            active = selected.isNotEmpty(),
            onClick = { onSelect(cycleOption(sources, selected)) },
        )
    }
}

private fun cycleOption(options: List<String>, current: String): String {
    if (options.isEmpty()) return ""
    val idx = options.indexOfFirst { it.equals(current, ignoreCase = true) }
    return when {
        idx < 0 -> options.first()
        idx == options.lastIndex -> ""
        else -> options[idx + 1]
    }
}

@Composable
private fun FilterCycleField(label: String, value: String, active: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val shape = RoundedCornerShape(10.dp)
    val border = if (i.state.hoverVisible || i.state.ringVisible) colors.accent else if (active) colors.line3 else colors.line
    Row(
        Modifier.ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(colors.bg.copy(alpha = 0.55f)).border(1.dp, border, shape)
            .lsClickable(i, onClick, label = "$label : $value")
            .heightIn(min = 34.dp).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LsText(label, style = type.cardMeta.copy(fontSize = 11.sp), color = colors.dim, maxLines = 1)
        LsText(value, style = type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = if (active) colors.textHi else colors.soft, maxLines = 1)
    }
}

@Composable
private fun FilterPill(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val shape = RoundedCornerShape(999.dp)
    val bg = if (selected) colors.text else colors.bg.copy(alpha = 0.45f)
    val fg = if (selected) colors.bg else if (i.state.hoverVisible) colors.textHi else colors.muted
    val border = if (selected) colors.text else if (i.state.hoverVisible) colors.accent else colors.line2
    Box(
        Modifier.ring(LsRings.control(), 16.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(bg).border(1.dp, border, shape)
            .lsClickable(i, onClick, role = Role.Tab, label = label)
            .heightIn(min = 32.dp).padding(horizontal = 11.dp, vertical = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(label, style = type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = fg, maxLines = 1)
    }
}

@Composable
private fun GuideSearchInput(value: String, label: String, placeholder: String, onValueChange: (String) -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier.widthIn(min = 180.dp, max = 240.dp).heightIn(min = 34.dp)
            .clip(shape).background(colors.bg.copy(alpha = 0.65f)).border(1.dp, colors.line2, shape)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LsIcon(LsIcons.Search, tint = colors.dim, size = 15.dp, contentDescription = label)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) LsText(placeholder, style = type.cardMeta.copy(fontSize = 12.sp), color = colors.dim, maxLines = 1)
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                textStyle = type.cardMeta.copy(fontSize = 12.sp, color = colors.textHi),
                cursorBrush = SolidColor(colors.accent),
                modifier = Modifier.navLeaf().fillMaxWidth(),
            )
        }
    }
}

/** Barre latérale verticale des catégories du guide TV avec compteurs (`tv.ts` `.tv-cats`). */
@Composable
internal fun GuideCategorySidebar(
    entries: List<GuideSidebarEntry>,
    selectedId: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier.width(210.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        entries.forEach { entry ->
            GuideSidebarItem(entry, entry.id == selectedId) { onSelect(entry.id) }
        }
    }
}

private data class SidebarStyle(
    val bg: androidx.compose.ui.graphics.Color,
    val border: androidx.compose.ui.graphics.Color,
    val label: androidx.compose.ui.graphics.Color,
    val weight: FontWeight,
    val countBg: androidx.compose.ui.graphics.Color,
    val countText: androidx.compose.ui.graphics.Color,
)

@Composable
private fun sidebarStyle(selected: Boolean, hover: Boolean, ring: Boolean): SidebarStyle {
    val c = LocalLsColors.current
    return if (selected) {
        SidebarStyle(c.accent.copy(alpha = 0.16f), c.accent, c.textHi, FontWeight.Bold, c.accent.copy(alpha = 0.25f), c.textHi)
    } else {
        SidebarStyle(
            if (hover) c.surface2 else c.bg.copy(alpha = 0f),
            if (ring) c.accent else c.line.copy(alpha = 0f),
            c.soft,
            FontWeight.Medium,
            c.surface2,
            c.dim,
        )
    }
}

@Composable
private fun GuideSidebarItem(entry: GuideSidebarEntry, selected: Boolean, onClick: () -> Unit) {
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val s = sidebarStyle(selected, i.state.hoverVisible, i.state.ringVisible)
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier.fillMaxWidth()
            .ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(s.bg).border(1.dp, s.border, shape)
            .lsClickable(i, onClick, role = Role.Tab, label = entry.label)
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        LsText(entry.label, Modifier.weight(1f), style = type.bodySmall.copy(fontSize = 13.sp, fontWeight = s.weight), color = s.label, maxLines = 1)
        Box(Modifier.clip(RoundedCornerShape(999.dp)).background(s.countBg).padding(horizontal = 7.dp, vertical = 2.dp)) {
            LsText(entry.count.toString(), style = type.cardMeta.copy(fontSize = 11.sp, fontWeight = FontWeight.SemiBold), color = s.countText, maxLines = 1)
        }
    }
}
