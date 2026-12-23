package app.laststream.ui.screens.tv

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvTime
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.utcOffsetMinutes

internal const val EPG_HOURS = 6
internal const val SLOT_MINUTES = 30
internal const val SLOT_WIDTH_DP = 160f
internal const val DP_PER_MIN = SLOT_WIDTH_DP / SLOT_MINUTES
private const val EPG_PAGE = 20

/** Début de la fenêtre EPG : demi-heure pleine précédant `now - 30 min` (`tv.ts` `tvWindow`). */
internal fun epgWindowStart(now: Long): Long = ((now - 1800L) / 1800L) * 1800L

/** Position horizontale (dp) d'un instant dans la grille EPG. */
internal fun epgOffsetDp(sec: Long, windowStart: Long): Float = ((sec - windowStart) / 60f) * DP_PER_MIN

/** Largeur proportionnelle (dp) d'un programme dans la fenêtre EPG. */
internal fun epgCellWidthDp(start: Long, stop: Long, windowStart: Long, windowEnd: Long): Float {
    val s = maxOf(start, windowStart)
    val e = minOf(stop, windowEnd)
    return (((e - s) / 60f) * DP_PER_MIN - 4f).coerceAtLeast(36f)
}

/** Largeur d'un programme dans le guide : 4 dp par minute, entre 140 et 420 dp (compatibilité tests). */
internal fun programWidth(p: EpgProgram, now: Long): Dp {
    val minutes = (p.stop - maxOf(p.start, now - 3600)) / 60
    return (minutes * 4).toInt().coerceIn(140, 420).dp
}

/** Programme sélectionné dans la grille EPG (affiché dans le bandeau d'aperçu). */
internal data class SelectedEpgProgram(val channel: TvChannel, val program: EpgProgram)

/** Bandeau d'aperçu du programme sélectionné (`tv.ts` `.tv-detail.glass`). */
@Composable
internal fun GuideProgramPreview(
    selected: SelectedEpgProgram?,
    now: Long,
    onWatch: (TvChannel) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(14.dp)
    Box(
        modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        if (selected == null) {
            LsText(TvStrings.current.guideHint, style = LocalLsType.current.bodySmall, color = colors.muted, maxLines = 2)
        } else {
            GuideProgramPreviewBody(selected, now) { onWatch(selected.channel) }
        }
    }
}

@Composable
private fun GuideProgramPreviewBody(selected: SelectedEpgProgram, now: Long, onWatch: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val ch = selected.channel
    val p = selected.program
    val off = utcOffsetMinutes(p.start * 1000)
    val mins = ((p.stop - p.start) / 60).coerceAtLeast(1)
    val parts = listOfNotNull(
        "${TvTime.hhmm(p.start, off)} – ${TvTime.hhmm(p.stop, off)}",
        "$mins min",
        t.onAirNow.takeIf { p.start <= now && now < p.stop },
        p.category.takeIf { it.isNotBlank() },
    )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        if (p.icon != null) {
            LsImage(p.icon, p.title, Modifier.size(120.dp, 68.dp).clip(RoundedCornerShape(8.dp)), contentScale = ContentScale.Crop)
        } else {
            ChannelLogo(ch, width = 76.dp, height = 46.dp, radius = 8.dp)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            LsText(ch.name, style = type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.accent, maxLines = 1)
            LsText(p.title, style = type.rowTitle.copy(fontSize = 18.sp), maxLines = 1)
            LsText(parts.joinToString(" · "), style = type.cardMeta, color = colors.muted, maxLines = 1)
            if (p.desc.isNotBlank()) LsText(p.desc, style = type.bodySmall, color = colors.soft, maxLines = 2)
        }
        LsButton(t.watchAction, onWatch, icon = LsIcons.Play, size = LsButtonSize.Pill)
    }
}

/**
 * Grille EPG alignée sur le temps (`tv.ts` `epgShell`, `epgRowHTML`, `fillEpgRow`) : règle horaire par tranches de 30 min,
 * colonne des chaînes (favori + logo + numéro + nom), cellules proportionnelles et ligne verticale accent « Maintenant ».
 */
@Composable
internal fun GuideEpgGrid(
    channels: List<TvChannel>,
    hub: TvHubState,
    selected: SelectedEpgProgram?,
    now: Long,
    onSelect: (SelectedEpgProgram) -> Unit,
    onWatch: (TvChannel) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val chColW = if (metrics.isMobile) 144.dp else 224.dp
    val w0 = epgWindowStart(now)
    val w1 = w0 + EPG_HOURS * 3600L
    val totalWidth = (EPG_HOURS * 60 * DP_PER_MIN).dp
    val nowX = epgOffsetDp(now, w0).coerceIn(0f, EPG_HOURS * 60 * DP_PER_MIN)
    val hScroll = rememberScrollState()
    val shape = RoundedCornerShape(14.dp)

    Column(modifier.fillMaxSize().clip(shape).background(colors.surface).border(1.dp, colors.line, shape)) {
        EpgTimeRuler(w0, chColW, totalWidth, nowX, hScroll)
        LazyColumn(Modifier.fillMaxSize(), state = rememberLazyListState()) {
            itemsIndexed(channels, key = { _, ch -> ch.id }) { i, ch ->
                if (i % EPG_PAGE == 0) LaunchedEffect(channels.size, i) { hub.ensurePrograms(channels.drop(i).take(EPG_PAGE), now) }
                val fav = GuideFav(hub.isFavorite(ch.id)) { hub.toggleFavorite(ch) }
                EpgChannelRow(
                    ch = ch,
                    programs = hub.programs[ch.epgId],
                    w0 = w0,
                    w1 = w1,
                    now = now,
                    nowX = nowX,
                    chColW = chColW,
                    totalWidth = totalWidth,
                    hScroll = hScroll,
                    fav = fav,
                    selected = selected?.takeIf { it.channel.id == ch.id }?.program,
                    onSelect = { onSelect(SelectedEpgProgram(ch, it)) },
                    onWatch = { onWatch(ch) },
                )
            }
        }
    }
}

@Composable
private fun EpgTimeRuler(w0: Long, chColW: Dp, totalWidth: Dp, nowX: Float, hScroll: ScrollState) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val off = utcOffsetMinutes(w0 * 1000)
    Row(
        Modifier.fillMaxWidth().height(38.dp).background(colors.surface2)
            .border(1.dp, colors.line),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(chColW).fillMaxHeight().padding(horizontal = 12.dp), contentAlignment = Alignment.CenterStart) {
            LsText(t.channelCol, style = type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.dim, maxLines = 1)
        }
        Box(Modifier.weight(1f).fillMaxHeight().horizontalScroll(hScroll)) {
            Row(Modifier.width(totalWidth).fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
                repeat(EPG_HOURS * 2) { slot ->
                    val ts = w0 + slot * 1800L
                    Box(Modifier.width(SLOT_WIDTH_DP.dp).fillMaxHeight(), contentAlignment = Alignment.CenterStart) {
                        Box(Modifier.width(1.dp).fillMaxHeight().background(colors.line))
                        LsText(
                            TvTime.hhmm(ts, off),
                            Modifier.padding(start = 8.dp),
                            style = type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                            color = colors.muted,
                            maxLines = 1,
                        )
                    }
                }
            }
            Box(Modifier.offset(x = nowX.dp).width(2.dp).fillMaxHeight().background(colors.accent).zIndex(4f))
        }
    }
}

@Composable
private fun EpgChannelRow(
    ch: TvChannel,
    programs: List<EpgProgram>?,
    w0: Long,
    w1: Long,
    now: Long,
    nowX: Float,
    chColW: Dp,
    totalWidth: Dp,
    hScroll: ScrollState,
    fav: GuideFav,
    selected: EpgProgram?,
    onSelect: (EpgProgram) -> Unit,
    onWatch: () -> Unit,
) {
    val colors = LocalLsColors.current
    Row(
        Modifier.fillMaxWidth().height(66.dp).border(0.5.dp, colors.line.copy(alpha = 0.5f)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        EpgChannelLabel(ch, chColW, fav, onWatch)
        EpgChannelTimeline(programs, w0, w1, now, nowX, totalWidth, hScroll, selected, onSelect, onWatch, Modifier.weight(1f))
    }
}

@Composable
private fun EpgChannelLabel(ch: TvChannel, chColW: Dp, fav: GuideFav, onWatch: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    Row(
        Modifier.width(chColW).fillMaxHeight().background(colors.surface).padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        FavStar(ch.name, fav)
        Row(
            Modifier.weight(1f).fillMaxHeight()
                .ring(LsRings.control(), 8.dp) { if (i.state.ringVisible) 1f else 0f }
                .clip(RoundedCornerShape(8.dp))
                .background(if (i.state.hoverVisible) colors.surface2 else colors.bg.copy(alpha = 0f))
                .lsClickable(i, onWatch, label = fill(TvStrings.current.watchName, "name" to ch.name))
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ChannelLogo(ch, width = 42.dp, height = 26.dp, radius = 5.dp)
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                ch.num?.let { ChannelNumber(it) }
                LsText(ch.name, style = type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.textHi, maxLines = 1)
            }
        }
    }
}

@Composable
private fun EpgChannelTimeline(
    programs: List<EpgProgram>?,
    w0: Long,
    w1: Long,
    now: Long,
    nowX: Float,
    totalWidth: Dp,
    hScroll: ScrollState,
    selected: EpgProgram?,
    onSelect: (EpgProgram) -> Unit,
    onWatch: () -> Unit,
    modifier: Modifier,
) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    val visible = programs.orEmpty().filter { it.stop > w0 && it.start < w1 }
    val emptyTitle = if (programs == null) "…" else t.noSchedule
    Box(modifier.fillMaxHeight().horizontalScroll(hScroll)) {
        Box(Modifier.width(totalWidth).fillMaxHeight().padding(vertical = 4.dp)) {
            if (visible.isEmpty()) {
                EpgCell(emptyTitle, t.watchLive, isNow = false, isSelected = false, Modifier.width(totalWidth - 4.dp).fillMaxHeight(), onWatch)
            } else {
                visible.forEach { p -> EpgProgramSlot(p, w0, w1, now, selected, onSelect, onWatch) }
            }
        }
        Box(Modifier.offset(x = nowX.dp).width(2.dp).fillMaxHeight().background(colors.accent).zIndex(5f))
    }
}

@Composable
private fun EpgProgramSlot(
    p: EpgProgram,
    w0: Long,
    w1: Long,
    now: Long,
    selected: EpgProgram?,
    onSelect: (EpgProgram) -> Unit,
    onWatch: () -> Unit,
) {
    val left = epgOffsetDp(maxOf(p.start, w0), w0)
    val width = epgCellWidthDp(p.start, p.stop, w0, w1)
    val isNow = p.start <= now && now < p.stop
    val isSel = selected != null && selected.start == p.start && selected.title == p.title
    val startLabel = TvTime.hhmm(p.start, utcOffsetMinutes(p.start * 1000))
    val click = if (isSel && isNow) onWatch else ({ onSelect(p) })
    EpgCell(p.title, startLabel, isNow, isSel, Modifier.offset(x = left.dp).width(width.dp).fillMaxHeight(), click)
}

@Composable
private fun EpgCell(
    title: String,
    time: String,
    isNow: Boolean,
    isSelected: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val active = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(8.dp)
    val bg = when {
        isSelected -> colors.accent.copy(alpha = 0.22f)
        isNow -> colors.surface3
        else -> colors.surface2.copy(alpha = 0.72f)
    }
    val border = when {
        isSelected || active -> colors.accent
        isNow -> colors.accent.copy(alpha = 0.45f)
        else -> colors.line
    }
    Box(
        modifier.ring(LsRings.control(), 8.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(bg).border(1.dp, border, shape)
            .lsClickable(i, onClick, label = "$title, $time")
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(title, style = type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.textHi, maxLines = 1)
            LsText(time, style = type.cardMeta.copy(fontSize = 11.sp), color = if (isNow) colors.accent else colors.dim, maxLines = 1)
        }
    }
}
