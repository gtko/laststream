package app.laststream.ui.screens.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvRank
import app.laststream.core.model.TvTime
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.shell.LocalPageInsets

/** Filtres du guide : toutes les chaînes, les favoris, la TNT numérotée, puis une pastille par source gratuite (Pluto TV, Samsung TV Plus…). */
internal fun guideFilters(channels: List<TvChannel>): List<String> =
    listOf(ALL, FAV, TNT) + channels.filter { it.num == null }.map { it.source }.filter { it.isNotBlank() }.distinct()

/**
 * Chaînes d'un filtre, favoris en tête (tv.ts `playableChannels`). « Favoris » : la version du catalogue de chaque favori,
 * sinon son instantané (chaîne hors du catalogue chargé), dans l'ordre d'ajout.
 */
internal fun applyGuideFilter(channels: List<TvChannel>, filter: String, favorites: List<TvChannel> = emptyList()): List<TvChannel> {
    val list = when (filter) {
        ALL -> channels
        FAV -> channels.associateBy { it.id }.let { byId -> favorites.map { byId[it.id] ?: it } }
        TNT -> channels.filter { it.num != null }
        else -> channels.filter { it.source == filter && it.num == null }
    }
    return TvFavorites.favoritesFirst(list, favorites)
}

/** Filtre « Favoris » du guide (lien « Gérer » de la rangée des favoris). */
internal const val FAV = "#fav"
private const val ALL = ""
private const val TNT = "#tnt"
private const val PAGE = 20

/** Largeur d'un programme dans le guide : 4 dp par minute, entre 140 et 420 dp. */
internal fun programWidth(p: EpgProgram, now: Long): Dp {
    val minutes = (p.stop - maxOf(p.start, now - 3600)) / 60
    return (minutes * 4).toInt().coerceIn(140, 420).dp
}

/**
 * Guide TV (`#/tv-live`) : toutes les chaînes gratuites du catalogue, classées (TNT d'abord), filtrables par source ; pour
 * chacune, le programme en cours et les suivants (six heures), un clic lance le direct.
 */
@Composable
internal fun TvGuideTab(hub: TvHubState, now: Long, top: Dp, header: @Composable () -> Unit) {
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    val filter = hub.guideFilter
    LaunchedEffect(hub) { hub.loadCatalog() }
    val catalog = hub.catalog
    val shown = catalog?.let { applyGuideFilter(it, filter, hub.favorites) }.orEmpty()
    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = top, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(key = "tabs") { header() }
        if (catalog != null) item(key = "filters") {
            LazyRow(contentPadding = PaddingValues(horizontal = metrics.gutter, vertical = metrics.ringRoom), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(guideFilters(catalog), key = { "f:$it" }) { f ->
                    val label = when (f) { ALL -> t.allChannels; FAV -> t.favorites; TNT -> t.freeChannels; else -> TvRank.sourceLabel(f) }
                    LsChip(label, filter == f, { hub.guideFilter = f })
                }
            }
        }
        when {
            hub.catalogFailed -> item(key = "error") { TvMessage(t.tvLoadFailed) }
            catalog == null -> item(key = "wait") { SkeletonRow() }
            shown.isEmpty() && filter == FAV -> item(key = "nofav") { TvMessage(t.noFavorites) }
            else -> itemsIndexed(shown, key = { _, ch -> ch.id }) { i, ch ->
                if (i % PAGE == 0) LaunchedEffect(filter, i) { hub.ensurePrograms(shown.drop(i).take(PAGE), now) }
                val fav = GuideFav(hub.isFavorite(ch.id)) { hub.toggleFavorite(ch) }
                GuideRow(ch, hub.programs[ch.epgId], now, fav) { nav.watch(ch, shown) }
            }
        }
    }
}

/** Ligne du guide : la chaîne (numéro, logo, nom), puis ses programmes de la fenêtre. */
@Composable
private fun GuideRow(ch: TvChannel, programs: List<EpgProgram>?, now: Long, fav: GuideFav, onWatch: () -> Unit) {
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    val upcoming = programs.orEmpty().filter { it.stop > now }.take(8)
    Row(Modifier.fillMaxWidth().padding(start = metrics.gutter), verticalAlignment = Alignment.CenterVertically) {
        FavStar(ch.name, fav)
        Column(Modifier.width(if (metrics.isMobile) 110.dp else 200.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            ChannelMark(ch, logoHeight = 24.dp)
            LsText(ch.name, style = type.cardMeta, color = colors.muted, maxLines = 1)
        }
        GuidePrograms(programs, upcoming, now, onWatch)
    }
}

@Composable
private fun GuidePrograms(programs: List<EpgProgram>?, upcoming: List<EpgProgram>, now: Long, onWatch: () -> Unit) {
    val metrics = LocalLsMetrics.current
    val t = TvStrings.current
    LazyRow(contentPadding = PaddingValues(end = metrics.gutter, top = metrics.ringRoom, bottom = metrics.ringRoom), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (upcoming.isEmpty()) {
            item(key = "none") { ProgramCell(if (programs == null) "…" else t.noSchedule, t.watchLive, null, 220.dp, onWatch) }
        } else {
            items(upcoming, key = { it.start }) { p -> GuideProgram(p, now, onWatch) }
        }
    }
}

@Composable
private fun GuideProgram(p: EpgProgram, now: Long, onWatch: () -> Unit) {
    val off = utcOffsetMinutes(p.start * 1000)
    val live = p.start <= now && now < p.stop
    ProgramCell(p.title, TvTime.hhmm(p.start, off) + " – " + TvTime.hhmm(p.stop, off), if (live) TvGuideRules.progress(p.start, p.stop, now) else null, programWidth(p, now), onWatch)
}

/** Case d'un programme (`.ec`) : titre, horaire, avancement si le programme passe. */
@Composable
private fun ProgramCell(title: String, sub: String, progress: Float?, width: Dp, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val active = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier.width(width).height(72.dp)
            .ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(if (progress != null) colors.surface2 else colors.surface)
            .border(1.dp, if (active) colors.accent else colors.line, shape)
            .lsClickable(i, onClick, label = "$title, $sub"),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LsText(title, style = type.cardTitle.copy(fontWeight = FontWeight.Bold), maxLines = 1)
            LsText(sub, style = type.cardMeta, color = if (progress != null) colors.accent else colors.dim, maxLines = 1)
        }
        if (progress != null) LsProgressBar(progress, Modifier.align(Alignment.BottomStart))
    }
}
