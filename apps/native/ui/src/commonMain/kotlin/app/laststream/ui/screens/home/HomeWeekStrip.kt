package app.laststream.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.CivilDate
import app.laststream.core.model.WeekLane
import app.laststream.core.model.WeekRelease
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.riseIn

private const val WEEK_DAY_MAX = 4
private val LaneCinemaBg = Color(0xFFFFD166)
private val LaneDigitalBg = Color(0xFF7EE0C3)
private val LaneSeriesBg = Color(0xFFB9A6FF)

/** Couleur de la pastille de voie dans la frise (`homeEditorial.css` `.wk-cinema`, `.wk-digital`, `.wk-series`). */
internal fun weekLaneBadgeColor(lane: WeekLane): Color = when (lane) {
    WeekLane.Cinema -> LaneCinemaBg
    WeekLane.Digital -> LaneDigitalBg
    WeekLane.Series -> LaneSeriesBg
}

/** Filtre les jours de la frise selon la voie sélectionnée (null = toutes les voies) et retire les jours vides. */
internal fun filterWeekDays(
    days: List<Pair<CivilDate, List<WeekRelease>>>,
    lane: WeekLane?,
): List<Pair<CivilDate, List<WeekRelease>>> = days.mapNotNull { (day, list) ->
    val filtered = if (lane == null) list else list.filter { it.lane == lane }
    filtered.takeIf { it.isNotEmpty() }?.let { day to it }
}

/** Voies réellement présentes dans la semaine (dans l'ordre Cinéma, Numérique, Séries). */
internal fun availableWeekLanes(days: List<Pair<CivilDate, List<WeekRelease>>>): List<WeekLane> {
    val present = days.flatMapTo(HashSet()) { (_, list) -> list.map { it.lane } }
    return listOf(WeekLane.Cinema, WeekLane.Digital, WeekLane.Series).filter { it in present }
}

/**
 * Frise « Sorties de la semaine » (`homeEditorial.ts` `.wk-section`) :
 * - filtres par voie (`Tout`, `Au cinéma`, `En numérique`, `Séries`) et accès direct au Calendrier ;
 * - colonnes par jour séparées par un filet vertical, jour courant souligné d'accent avec pastille ;
 * - 4 affiches par jour avec badge coloré de voie, puis tuile `+N / Afficher plus` pour déplier le jour.
 */
@Composable
internal fun WeekStrip(
    days: List<Pair<CivilDate, List<WeekRelease>>>,
    today: CivilDate,
    appeared: MutableSet<String>,
) {
    val nav = LocalNavigator.current
    val text = InsightsText.current
    val metrics = LocalLsMetrics.current
    val lanes = remember(days) { availableWeekLanes(days) }
    var selectedLane by remember { mutableStateOf<WeekLane?>(null) }
    var expandedDays by remember { mutableStateOf<Set<CivilDate>>(emptySet()) }
    val visibleDays = remember(days, selectedLane) { filterWeekDays(days, selectedLane) }
    if (visibleDays.isEmpty()) return

    val cardWidth = if (metrics.isTv) 184.dp else if (metrics.isMobile) 108.dp else 132.dp
    Column(Modifier.riseIn("home:week", appeared), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        WeekStripHeader(
            lanes = lanes,
            selected = selectedLane,
            onSelect = { selectedLane = it },
            onCalendar = { nav.go(Route.Calendar) },
        )
        Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = metrics.gutter, vertical = 8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            visibleDays.forEachIndexed { index, (day, list) ->
                if (index > 0) WeekDayDivider(metrics.isTv)
                WeekDayColumn(
                    day = day,
                    releases = list,
                    today = today,
                    expanded = day in expandedDays,
                    cardWidth = cardWidth,
                    onExpand = { expandedDays = expandedDays + day },
                    onOpen = { nav.go(Route.Detail(it.title.type, it.title.id)) },
                )
            }
        }
    }
}

@Composable
private fun WeekStripHeader(
    lanes: List<WeekLane>,
    selected: WeekLane?,
    onSelect: (WeekLane?) -> Unit,
    onCalendar: () -> Unit,
) {
    val text = InsightsText.current
    val metrics = LocalLsMetrics.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = metrics.gutter),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(text.weekReleases, style = LocalLsType.current.rowTitle, maxLines = 1)
        Row(
            Modifier.weight(1f).horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (lanes.size > 1) {
                LsChip(ExploreText.current.all, selected == null, { onSelect(null) })
                lanes.forEach { lane ->
                    LsChip(text.lane(lane.name), selected == lane, { onSelect(lane) })
                }
            }
        }
        LsButton(DiscoveryText.current.calendar, onCalendar, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

@Composable
private fun WeekDayDivider(isTv: Boolean) {
    val gap = if (isTv) 24.dp else 16.dp
    Box(
        Modifier.padding(horizontal = gap).padding(top = 6.dp).width(1.dp).height(180.dp)
            .background(LocalLsColors.current.line),
    )
}

@Composable
private fun WeekDayColumn(
    day: CivilDate,
    releases: List<WeekRelease>,
    today: CivilDate,
    expanded: Boolean,
    cardWidth: Dp,
    onExpand: () -> Unit,
    onOpen: (WeekRelease) -> Unit,
) {
    val text = InsightsText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val isToday = day == today
    val isPast = day < today
    val shown = if (expanded) releases else releases.take(WEEK_DAY_MAX)
    val rest = releases.size - shown.size
    val dayName = if (isToday) text.today else text.weekdaysShort[day.weekday]

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LsText(
                dayName,
                style = type.cardTitle.copy(fontWeight = FontWeight.Bold),
                color = if (isToday) colors.accent else colors.text,
                maxLines = 1,
            )
            LsText("${day.day}", style = type.cardMeta, color = colors.dim, maxLines = 1)
            if (isToday) Box(Modifier.size(6.dp).clip(CircleShape).background(colors.accent))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            shown.forEach { release ->
                WeekReleaseCard(release, cardWidth, dimmed = isPast, onClick = { onOpen(release) })
            }
            if (rest > 0) WeekMoreCard(rest, cardWidth, onClick = onExpand)
        }
    }
}

@Composable
private fun WeekReleaseCard(
    release: WeekRelease,
    width: Dp,
    dimmed: Boolean,
    onClick: () -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val laneLabel = InsightsText.current.lane(release.lane.name)
    FocusableCard(onClick, Modifier.width(width), grow = 1.05f, contentDescription = "${release.title.title}, $laneLabel") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(
                Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(8.dp)
                    .graphicsLayer { alpha = if (dimmed) 0.78f else 1f },
            ) {
                LsImage(
                    release.title.posterUrl ?: release.title.backdropUrl,
                    release.title.title,
                    Modifier.matchParentSize().cardImageZoom(),
                    fallback = {
                        Box(Modifier.matchParentSize().padding(bottom = 24.dp)) {
                            CardFallbackTitle(release.title.title)
                        }
                    },
                )
                Box(
                    Modifier.align(Alignment.BottomStart).padding(6.dp)
                        .clip(RoundedCornerShape(50))
                        .background(weekLaneBadgeColor(release.lane))
                        .padding(horizontal = 7.dp, vertical = 2.dp),
                ) {
                    LsText(
                        laneLabel,
                        style = type.tileOverlay.copy(fontSize = 10.5.sp, fontWeight = FontWeight.ExtraBold),
                        color = colors.onAccent,
                        maxLines = 1,
                    )
                }
            }
            LsText(
                release.title.title,
                style = type.cardMeta.copy(fontWeight = FontWeight.SemiBold),
                color = if (active) colors.text else colors.soft,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun WeekMoreCard(rest: Int, width: Dp, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val label = ExploreText.current.loadMore
    FocusableCard(onClick, Modifier.width(width), grow = 1.05f, contentDescription = "+$rest $label") {
        Column(
            Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(8.dp)
                .background(if (active) colors.surface2 else colors.surface)
                .border(1.dp, colors.line3, RoundedCornerShape(8.dp))
                .padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
        ) {
            LsText("+$rest", style = type.rowTitle.copy(fontSize = 24.sp), color = colors.text, maxLines = 1)
            LsText(label, style = type.cardMeta, color = colors.soft, maxLines = 2, align = TextAlign.Center)
        }
    }
}
