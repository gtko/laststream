package app.laststream.ui.screens.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.i18n.TvTexts
import app.laststream.core.model.TvAiring
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvTime
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.design.Top10Card
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Navigator
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.shell.LocalPageInsets

private val KickerRed = Color(0xFFFF6B57)
private const val WEEK_SEC = 7L * 86_400L

/** Onglet de genre Replay (identifiant TMDB → libellé). */
internal data class ReplayGenreTab(val id: Int?, val label: String)

/** Émission mise en avant dans le bandeau Replay (`shows.ts` `heroShow`). */
internal data class ReplayHeroShow(val show: TvShow, val airing: TvAiring?, val tonight: Boolean)

internal fun replayGenreTabs(t: TvTexts): List<ReplayGenreTab> = listOf(
    ReplayGenreTab(null, t.tabAll),
    ReplayGenreTab(10764, t.tabReality),
    ReplayGenreTab(10767, t.tabTalk),
    ReplayGenreTab(35, t.tabComedy),
    ReplayGenreTab(10763, t.tabNewsMag),
    ReplayGenreTab(99, t.tabDocs),
    ReplayGenreTab(10751, t.tabFamily),
)

internal fun replayGenreLabel(show: TvShow, t: TvTexts): String {
    val map = mapOf(
        10764 to t.tabReality,
        10767 to t.tabTalk,
        35 to t.tabComedy,
        10763 to t.tabNewsMag,
        99 to t.tabDocs,
        10751 to t.tabFamily,
    )
    return show.genreIds.firstNotNullOfOrNull { map[it] }
        ?: show.airings.firstOrNull()?.program?.category?.takeIf { it.isNotBlank() }
        ?: t.showKind
}

internal fun filterReplayShows(shows: List<TvShow>, genreId: Int?): List<TvShow> =
    if (genreId == null) shows else shows.filter { genreId in it.genreIds }

/** Sélectionne l'émission de la soirée (20 h 30 – 22 h) ou la plus populaire (`shows.ts` `heroShow`). */
internal fun pickReplayHero(shows: List<TvShow>, now: Long, offsetMin: Int): ReplayHeroShow? {
    if (shows.isEmpty()) return null
    val today = TvTime.localDate(now, offsetMin)
    val from = TvTime.localEpoch(today, 20, 30, offsetMin)
    val to = TvTime.localEpoch(today, 22, 0, offsetMin)
    val pool = shows.filter { !it.backdropUrl.isNullOrBlank() }.ifEmpty { shows }
    if (from != null && to != null) {
        val tonight = pool.firstOrNull { s -> s.airings.any { it.program.start in from until to } }
        if (tonight != null) {
            val a = tonight.airings.first { it.program.start in from until to }
            return ReplayHeroShow(tonight, a, tonight = true)
        }
    }
    val top = pool.maxByOrNull { it.popularity } ?: return null
    return ReplayHeroShow(top, top.airings.firstOrNull(), tonight = false)
}

/** Incontournables de la semaine : les 6 plus populaires diffusées dans les 7 jours (`shows.ts` `weekPicks`). */
internal fun pickWeekHighlights(shows: List<TvShow>, now: Long, max: Int = 6): List<TvShow> {
    val end = now + WEEK_SEC
    val withAiring = shows.filter { s -> s.airings.any { it.program.start < end } }
    return (withAiring.ifEmpty { shows }).sortedByDescending { it.popularity }.take(max)
}

/**
 * Onglet Replay (`#/emissions`, parité Tauri `apps/web/src/ui/shows.ts`) : bandeau « L'émission de la soirée »,
 * onglets de catégories, grille « Les incontournables de la semaine », rangée « Top 10 des émissions »,
 * « Rattrape en replay » et grille complète.
 */
@Composable
internal fun TvReplayTab(hub: TvHubState, now: Long, top: Dp, header: @Composable () -> Unit) {
    val nav = LocalNavigator.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    val off = utcOffsetMinutes(now * 1000)
    var selectedGenre by rememberSaveable { mutableStateOf<Int?>(null) }
    val allShows = hub.shows

    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = top, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        item(key = "tabs") { header() }
        when {
            hub.failed && allShows == null -> item(key = "error") { TvMessage(t.tvLoadFailed) }
            allShows == null -> item(key = "wait") { SkeletonRow() }
            else -> replaySections(allShows, hub, selectedGenre, { selectedGenre = it }, now, off, nav, t)
        }
    }
}

private fun LazyListScope.replaySections(
    allShows: List<TvShow>,
    hub: TvHubState,
    selectedGenre: Int?,
    onSelectGenre: (Int?) -> Unit,
    now: Long,
    off: Int,
    nav: Navigator,
    t: TvTexts,
) {
    val hero = pickReplayHero(allShows, now, off)
    val filtered = filterReplayShows(allShows, selectedGenre)
    val week = pickWeekHighlights(filtered, now)
    val top10 = filtered.sortedByDescending { it.popularity }.take(10)
    val playable = hub.guide?.channels.orEmpty().filter { it.streams.isNotEmpty() }
    if (hero != null) {
        item(key = "hero") {
            ReplayHeroBanner(hero, now, hero.show.id in hub.notifiedShows, { nav.openShow(hero.show) }, { hub.toggleNotify(hero.show.id) }) { ch ->
                hub.rememberWatched(ch)
                nav.watch(ch, playable.ifEmpty { listOf(ch) })
            }
        }
    }
    item(key = "genres") { ReplayGenreBar(replayGenreTabs(t), selectedGenre, onSelectGenre) }
    if (week.isNotEmpty()) {
        item(key = "week") {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                SectionHeader(t.weekPicks)
                CardGrid(week, minWidth = 290.dp) { s -> WeekHighlightCard(s, now, off, t) { nav.openShow(s) } }
            }
        }
    }
    if (top10.isNotEmpty()) {
        item(key = "top10") {
            ContentRow(top10, title = t.top10Shows, key = { it.id }) { idx, s -> Top10Card(idx + 1, s.name, s.posterUrl, { nav.openShow(s) }) }
        }
    }
    if (hub.replay.isNotEmpty()) {
        item(key = "freeReplay") {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SectionHeader(t.catchUp, hint = t.replayHint)
                ContentRow(hub.replay, key = { it.id }) { _, s -> ReplayCard(s, { nav.openShow(s) }) }
            }
        }
    }
    if (filtered.isNotEmpty()) {
        item(key = "all") { ReplayAllShowsGrid(filtered, nav, t) }
    }
}

@Composable
private fun ReplayGenreBar(tabs: List<ReplayGenreTab>, selectedGenre: Int?, onSelect: (Int?) -> Unit) {
    val metrics = LocalLsMetrics.current
    LazyRow(
        contentPadding = PaddingValues(horizontal = metrics.gutter, vertical = metrics.ringRoom),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(tabs, key = { it.id ?: -1 }) { tab -> LsChip(tab.label, selectedGenre == tab.id, { onSelect(tab.id) }) }
    }
}

@Composable
private fun ReplayAllShowsGrid(shows: List<TvShow>, nav: Navigator, t: TvTexts) {
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionHeader(t.allShows)
        CardGrid(shows, minWidth = if (metrics.isMobile) 110.dp else 160.dp, gap = 16.dp) { s ->
            PosterCard(s.name, s.posterUrl, { nav.openShow(s) }, Modifier.fillMaxWidth(), subtitle = showSubtitle(s), showSubtitle = true, width = Dp.Unspecified)
        }
    }
}

@Composable
private fun ReplayHeroBanner(
    hero: ReplayHeroShow,
    now: Long,
    notified: Boolean,
    onOpen: () -> Unit,
    onNotify: () -> Unit,
    onWatch: (TvChannel) -> Unit,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val s = hero.show
    val mobile = metrics.isMobile
    val outerPad = if (mobile) 16.dp else metrics.gutter
    val minHeight = if (mobile) 260.dp else 320.dp
    val bodyFrac = if (mobile) 1f else 0.65f
    val innerPad = if (mobile) 20.dp else 36.dp
    val titleSize = if (mobile) 26.sp else 38.sp
    val kicker = if (hero.tonight) t.showOfEvening else t.featuredShow
    val whenLine = formatReplayAiring(hero.airing, hero.tonight, now, utcOffsetMinutes(now * 1000), t)
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier.padding(horizontal = outerPad).fillMaxWidth().heightIn(min = minHeight)
            .clip(shape).background(colors.surface).border(1.dp, colors.line2, shape),
    ) {
        ReplayHeroBackdrop(s)
        Column(
            Modifier.align(Alignment.BottomStart).fillMaxWidth(bodyFrac).padding(horizontal = innerPad, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            LsText(kicker, style = type.eyebrow.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em), color = KickerRed, uppercase = true, maxLines = 1)
            LsText(s.name, style = type.pageTitle.copy(fontSize = titleSize, lineHeight = 1.08.em), maxLines = 2)
            LsText(whenLine, style = type.body15, color = colors.soft, maxLines = 1)
            if (s.overview.isNotBlank()) LsText(s.overview, style = type.bodySmall, color = colors.muted, maxLines = 3)
            ReplayHeroActions(hero.airing, now, notified, onOpen, onNotify, onWatch)
        }
    }
}

@Composable
private fun ReplayHeroBackdrop(show: TvShow) {
    val colors = LocalLsColors.current
    val img = show.backdropUrl ?: show.posterUrl
    Box(Modifier.fillMaxSize()) {
        if (img != null) LsImage(img, show.name, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        Box(
            Modifier.matchParentSize().background(
                Brush.horizontalGradient(0f to colors.bg.copy(alpha = 0.94f), 0.55f to colors.bg.copy(alpha = 0.72f), 1f to colors.bg.copy(alpha = 0.25f)),
            ),
        )
        Box(
            Modifier.matchParentSize().background(
                Brush.verticalGradient(0f to Color.Transparent, 0.6f to colors.bg.copy(alpha = 0.35f), 1f to colors.bg.copy(alpha = 0.92f)),
            ),
        )
    }
}

@Composable
private fun ReplayHeroActions(
    airing: TvAiring?,
    now: Long,
    notified: Boolean,
    onOpen: () -> Unit,
    onNotify: () -> Unit,
    onWatch: (TvChannel) -> Unit,
) {
    val t = TvStrings.current
    val liveChannel = airing?.takeIf { it.program.start <= now && now < it.program.stop && it.channel.streams.isNotEmpty() }?.channel
    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (liveChannel != null) {
            LsButton(t.watchLive, { onWatch(liveChannel) }, icon = LsIcons.Play, size = LsButtonSize.Pill)
            LsButton(t.seeDetails, onOpen, kind = LsButtonKind.Ghost, size = LsButtonSize.Pill)
        } else {
            LsButton(t.seeDetails, onOpen, size = LsButtonSize.Pill)
            LsButton(if (notified) t.notified else t.notifyMe, onNotify, icon = LsIcons.Bell, kind = LsButtonKind.Ghost, size = LsButtonSize.Pill)
        }
    }
}

/** Carte sombre à dégradé « Les incontournables de la semaine » (16:10, pastille En direct, surtitre rouge, horaire). */
@Composable
private fun WeekHighlightCard(show: TvShow, now: Long, offsetMin: Int, t: TvTexts, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val a = show.airings.firstOrNull()
    val live = a != null && a.program.start <= now && now < a.program.stop
    val sub = formatReplayAiring(a, tonight = false, now = now, offsetMin = offsetMin, t = t)
    val eyebrow = replayGenreLabel(show, t)
    val img = show.backdropUrl ?: show.posterUrl

    FocusableCard(onClick, Modifier.fillMaxWidth(), grow = metrics.landGrow, contentDescription = "${show.name}, $sub") {
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 10f)
                .clip(RoundedCornerShape(metrics.cardRadius))
                .mediaBackdrop()
                .border(1.dp, colors.line2, RoundedCornerShape(metrics.cardRadius)),
        ) {
            LsImage(img, show.name, Modifier.matchParentSize(), contentScale = ContentScale.Crop, fallback = { CardFallbackTitle(show.name) })
            Box(
                Modifier.matchParentSize().background(
                    Brush.verticalGradient(0f to Color.Transparent, 0.42f to colors.bg.copy(alpha = 0.28f), 1f to colors.bg.copy(alpha = 0.94f)),
                ),
            )
            if (live) LiveBadge(t.live, Modifier.align(Alignment.TopEnd).padding(12.dp))
            Column(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                LsText(
                    eyebrow,
                    style = type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em),
                    color = KickerRed,
                    uppercase = true,
                    maxLines = 1,
                )
                LsText(show.name, style = type.tileName.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold), color = Color.White, maxLines = 1)
                LsText(sub, style = type.cardMeta, color = colors.soft, maxLines = 1)
            }
        }
    }
}

private fun formatReplayAiring(a: TvAiring?, tonight: Boolean, now: Long, offsetMin: Int, t: TvTexts): String {
    if (a == null) return t.showKind
    val p = a.program
    val live = p.start <= now && now < p.stop
    val dur = ((p.stop - p.start) / 60).toInt()
    val durText = if (dur >= 60) "${dur / 60} h ${(dur % 60).toString().padStart(2, '0')}" else if (dur > 0) "$dur min" else ""
    val base = when {
        live -> "${t.live} · ${a.channel.name}"
        tonight -> "${t.tonightTitle} ${TvTime.hhmm(p.start, offsetMin)} · ${a.channel.name}"
        else -> "${TvTime.hhmm(p.start, offsetMin)} · ${a.channel.name}"
    }
    return if (durText.isNotEmpty()) "$base · $durText" else base
}
