package app.laststream.ui.screens.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.TvChannel
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.shell.LocalPageInsets

/**
 * Guide TV complet (`#/tv-live`, parité Tauri `apps/web/src/ui/tv.ts`) : en-tête avec reprise de la dernière chaîne
 * et accès playlist, barre de filtres (Pays, Langue, Catégorie, Source, Recherche, Fiable), disposition deux colonnes
 * sur bureau/TV (sidebar catégories avec compteurs à gauche, aperçu du programme sélectionné + grille EPG temporelle
 * avec ligne « Maintenant » à droite).
 */
@Composable
internal fun TvGuideTab(hub: TvHubState, now: Long, top: Dp, header: @Composable () -> Unit) {
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    LaunchedEffect(hub) { hub.loadCatalog() }

    var filters by remember(hub.guideFilter) { mutableStateOf(GuideFilterState(category = hub.guideFilter)) }
    var showPlaylist by remember { mutableStateOf(false) }
    var selectedProgram by remember { mutableStateOf<SelectedEpgProgram?>(null) }

    val catalog = hub.catalog
    val shown = catalog?.let { filterGuideChannels(it, filters, hub.favorites) }.orEmpty()
    val sidebarEntries = catalog?.let { guideSidebarEntries(it, hub.favorites, filters, t) }.orEmpty()
    val watchChannel: (TvChannel) -> Unit = { ch ->
        hub.rememberWatched(ch)
        nav.watch(ch, shown.ifEmpty { listOf(ch) })
    }

    Column(
        Modifier.fillMaxSize().padding(top = top, bottom = insets.bottom + 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        header()
        GuideHeaderBar(
            lastChannel = hub.lastChannel,
            playlistOpen = showPlaylist,
            onResume = { hub.lastChannel?.let(watchChannel) },
            onTogglePlaylist = { showPlaylist = !showPlaylist },
            modifier = Modifier.padding(horizontal = metrics.gutter),
        )
        if (catalog != null) {
            GuideFilterBar(catalog, filters, { next ->
                filters = next
                hub.guideFilter = next.category
            }, Modifier.padding(horizontal = metrics.gutter))
        }
        if (showPlaylist) GuidePlaylistPanel(Modifier.padding(horizontal = metrics.gutter))
        GuideBody(
            hub = hub,
            catalog = catalog,
            shown = shown,
            sidebarEntries = sidebarEntries,
            selectedCategory = filters.category,
            selectedProgram = selectedProgram,
            now = now,
            onSelectCategory = { id ->
                filters = filters.copy(category = id)
                hub.guideFilter = id
            },
            onSelectProgram = { selectedProgram = it },
            onWatch = watchChannel,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun GuideBody(
    hub: TvHubState,
    catalog: List<TvChannel>?,
    shown: List<TvChannel>,
    sidebarEntries: List<GuideSidebarEntry>,
    selectedCategory: String,
    selectedProgram: SelectedEpgProgram?,
    now: Long,
    onSelectCategory: (String) -> Unit,
    onSelectProgram: (SelectedEpgProgram) -> Unit,
    onWatch: (TvChannel) -> Unit,
    modifier: Modifier = Modifier,
) {
    val metrics = LocalLsMetrics.current
    val t = TvStrings.current
    when {
        hub.catalogFailed -> TvMessage(t.tvLoadFailed)
        catalog == null -> SkeletonRow()
        metrics.isMobile -> Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LazyRow(contentPadding = PaddingValues(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(sidebarEntries, key = { it.id }) { e ->
                    LsChip(e.label, selectedCategory == e.id, { onSelectCategory(e.id) }, count = e.count.toString())
                }
            }
            GuideMainPane(shown, selectedCategory, hub, selectedProgram, now, onSelectProgram, onWatch, Modifier.weight(1f).padding(horizontal = metrics.gutter))
        }
        else -> Row(
            modifier.fillMaxWidth().padding(horizontal = metrics.gutter),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            GuideCategorySidebar(sidebarEntries, selectedCategory, onSelectCategory, Modifier.fillMaxHeight())
            GuideMainPane(shown, selectedCategory, hub, selectedProgram, now, onSelectProgram, onWatch, Modifier.weight(1f).fillMaxHeight())
        }
    }
}

@Composable
private fun GuideHeaderBar(
    lastChannel: TvChannel?,
    playlistOpen: Boolean,
    onResume: () -> Unit,
    onTogglePlaylist: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    Row(
        modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LsText(
                t.guideEyebrow,
                style = type.eyebrow.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em),
                color = colors.accent,
                uppercase = true,
                maxLines = 1,
            )
            LsText(t.tvLiveTitle, style = type.pageTitle, maxLines = 1)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (lastChannel != null) {
                LsButton(t.resumeLastChannel, onResume, icon = LsIcons.Play, size = LsButtonSize.Pill)
            }
            LsButton(
                t.myPlaylist,
                onTogglePlaylist,
                icon = LsIcons.Gear,
                kind = if (playlistOpen) LsButtonKind.Primary else LsButtonKind.Ghost,
                size = LsButtonSize.Pill,
            )
        }
    }
}

@Composable
private fun GuidePlaylistPanel(modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(colors.surface2).border(1.dp, colors.line2, shape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        LsText(t.myPlaylist, style = type.cardTitle.copy(fontWeight = FontWeight.Bold), maxLines = 1)
        LsText(t.playlistNote, style = type.bodySmall, color = colors.muted, maxLines = 2)
    }
}

@Composable
private fun GuideMainPane(
    shown: List<TvChannel>,
    category: String,
    hub: TvHubState,
    selected: SelectedEpgProgram?,
    now: Long,
    onSelect: (SelectedEpgProgram) -> Unit,
    onWatch: (TvChannel) -> Unit,
    modifier: Modifier = Modifier,
) {
    val t = TvStrings.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GuideProgramPreview(selected, now, onWatch)
        when {
            shown.isEmpty() && category == FAV -> Box(Modifier.fillMaxWidth()) { TvMessage(t.noFavorites) }
            shown.isEmpty() -> Box(Modifier.fillMaxWidth()) { TvMessage(t.noChannelsForFilters) }
            else -> GuideEpgGrid(shown, hub, selected, now, onSelect, onWatch, Modifier.weight(1f))
        }
    }
}
