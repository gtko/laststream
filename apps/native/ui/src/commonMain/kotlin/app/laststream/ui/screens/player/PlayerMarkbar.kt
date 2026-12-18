package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.FriendNote
import app.laststream.core.model.SkipKind
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlin.math.abs
import kotlin.math.roundToInt

/** Infobulle enrichie au survol de la barre de progression (`showHover` de `ui.ts`). */
@Immutable
data class SeekHoverInfo(
    val clock: String,
    val label: String? = null,
    val quote: String? = null,
    val hoveredChapter: AutoChapter? = null,
    val hoveredNotes: List<FriendNote> = emptyList(),
)

/** Logique pure de la markbar enrichie (couleurs de segments, survol chapitre/note, bornage tooltip). */
object MarkbarLogic {
    val INTRO_COLOR = Color(0xD9FFD166)
    val RECAP_COLOR = Color(0xD9FFD166)
    val CREDITS_COLOR = Color(0xCC6EC6FF)
    val PREVIEW_COLOR = Color(0xCCA78BFA)

    fun colorFor(kind: SkipKind): Color = when (kind) {
        SkipKind.Intro -> INTRO_COLOR
        SkipKind.Recap -> RECAP_COLOR
        SkipKind.Credits, SkipKind.PostCredits -> CREDITS_COLOR
        SkipKind.Preview -> PREVIEW_COLOR
    }

    fun kindLabel(kind: SkipKind, french: Boolean = true): String {
        val (fr, en) = when (kind) {
            SkipKind.Intro -> "Intro" to "Intro"
            SkipKind.Recap -> "Récap" to "Recap"
            SkipKind.Credits -> "Générique" to "Credits"
            SkipKind.PostCredits -> "Scène post-générique" to "Post-credits"
            SkipKind.Preview -> "Aperçu" to "Preview"
        }
        return if (french) fr else en
    }

    fun chapterLabel(chapter: AutoChapter, french: Boolean = true): String = when (chapter.kind) {
        null -> chapter.title ?: if (french) "Scène ${chapter.n}" else "Scene ${chapter.n}"
        else -> kindLabel(chapter.kind, french)
    }

    /** Empêche l'infobulle de sortir à gauche ou à droite de la barre (`clampTooltip` du web). */
    fun clampTooltipX(cursorPx: Float, barWidthPx: Float, tooltipWidthPx: Float): Float {
        if (barWidthPx <= tooltipWidthPx) return 0f
        return (cursorPx - tooltipWidthPx / 2f).coerceIn(0f, barWidthPx - tooltipWidthPx)
    }

    /** Données complètes d'infobulle à la fraction [fraction] de la barre. */
    fun hoverInfo(
        fraction: Float,
        durationSec: Double,
        marks: List<SeekMark>,
        chapters: List<AutoChapter>,
        noteClusters: List<NoteCluster>,
        currentPosSec: Double,
        antiSpoiler: Boolean,
        french: Boolean = true,
    ): SeekHoverInfo {
        val f = fraction.coerceIn(0f, 1f)
        val time = if (durationSec > 0) f * durationSec else 0.0
        val seg = marks.firstOrNull { it.kind != null && f >= it.from && f <= it.to }
        val chap = findChapterAt(chapters, time, f, durationSec)
        val visibleNotes = findVisibleNotesAt(noteClusters, f * 100f, currentPosSec, antiSpoiler)
        val label = chap?.let { chapterLabel(it, french) } ?: seg?.kind?.let { kindLabel(it, french) }
        val quote = chap?.quote?.takeIf { it.isNotBlank() }?.let { "« $it »" }
        return SeekHoverInfo(EndTime.clock(time), label, quote, chap, visibleNotes)
    }

    private fun findChapterAt(chapters: List<AutoChapter>, time: Double, f: Float, durationSec: Double): AutoChapter? {
        if (durationSec <= 0.0) return null
        return chapters.firstOrNull { time >= it.start && time < it.end } ?: if (f >= 0.999f) chapters.lastOrNull() else null
    }

    private fun findVisibleNotesAt(clusters: List<NoteCluster>, pct: Float, currentPosSec: Double, antiSpoiler: Boolean): List<FriendNote> {
        val near = clusters.firstOrNull { abs(it.pct - pct) <= 1.6f } ?: return emptyList()
        return near.notes.filterNot { NotesTimelineLogic.isFuture(it.positionSec, currentPosSec, antiSpoiler) }
    }

    fun formatLength(seconds: Double, french: Boolean = true): String {
        val s = seconds.roundToInt().coerceAtLeast(0)
        return if (s >= 60) {
            val m = s / 60
            val r = (s % 60).toString().padStart(2, '0')
            if (french) "$m min $r s" else "${m}m ${r}s"
        } else "$s s"
    }
}

/** Dessine les marqueurs de notes horodatées sur la barre (points colorés, estompés si anti-spoiler). */
internal fun DrawScope.drawSeekNoteDots(
    clusters: List<NoteCluster>,
    currentPosSec: Double,
    antiSpoiler: Boolean,
    borderColor: Color,
    fallbackColor: Color,
) {
    val cy = size.height / 2f
    for (cluster in clusters) {
        val first = cluster.notes.firstOrNull() ?: continue
        val future = NotesTimelineLogic.isFuture(first.positionSec, currentPosSec, antiSpoiler)
        val alpha = if (future) 0.42f else 1f
        val x = size.width * (cluster.pct / 100f).coerceIn(0f, 1f)
        val r = if (cluster.notes.size > 1) 6.5.dp.toPx() else 5.dp.toPx()
        val dot = NotesTimelineLogic.parseHexColor(first.authorColor, fallbackColor)
        drawCircle(borderColor.copy(alpha = alpha), radius = r + 1.5.dp.toPx(), center = Offset(x, cy))
        drawCircle(dot.copy(alpha = alpha), radius = r, center = Offset(x, cy))
    }
}

/** Surlignage du chapitre actuellement survolé sur la piste (`.lp-chap-hl`). */
internal fun DrawScope.drawHoveredChapter(chapter: AutoChapter?, durationSec: Double, top: Float, h: Float, tint: Color) {
    if (chapter == null || durationSec <= 0.0) return
    val from = (chapter.start / durationSec).toFloat().coerceIn(0f, 1f)
    val to = (chapter.end / durationSec).toFloat().coerceIn(from, 1f)
    if (to <= from) return
    drawRect(tint, Offset(size.width * from, top - 1.dp.toPx()), Size(size.width * (to - from), h + 2.dp.toPx()))
}

/** Infobulle enrichie au survol de la barre : heure, segment/chapitre, réplique, et notes d'amis proches. */
@Composable
internal fun SeekHoverTooltip(info: SeekHoverInfo, cursorPx: Float, barWidthPx: Float) {
    val colors = Ls.colors
    var tipWidthPx by remember { mutableFloatStateOf(160f) }
    val xPx = MarkbarLogic.clampTooltipX(cursorPx, barWidthPx, tipWidthPx).roundToInt()
    val yOffsetPx = with(LocalDensity.current) { (-38).dp.roundToPx() } - tooltipExtraHeight(info)
    Column(
        Modifier
            .offset { IntOffset(xPx, yOffsetPx) }
            .onSizeChanged { tipWidthPx = it.width.toFloat().coerceAtLeast(1f) }
            .widthIn(min = 72.dp, max = 280.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xF2110F18))
            .border(1.dp, colors.line2, RoundedCornerShape(10.dp))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        TooltipHeaderRow(info.clock, info.label)
        info.quote?.let { LsText(it, style = Ls.type.cardMeta.copy(fontSize = 11.5.sp), color = colors.soft, maxLines = 2) }
        info.hoveredNotes.take(2).forEach { TooltipNoteRow(it) }
    }
}

private fun tooltipExtraHeight(info: SeekHoverInfo): Int = when {
    info.hoveredNotes.isNotEmpty() -> 58
    info.quote != null -> 28
    info.label != null -> 16
    else -> 0
}

@Composable
private fun TooltipHeaderRow(clock: String, label: String?) {
    val colors = Ls.colors
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        LsText(clock, style = Ls.type.contLeft.copy(fontSize = 12.5.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        label?.let { LsText("· $it", style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.accent, maxLines = 1) }
    }
}

@Composable
private fun TooltipNoteRow(note: FriendNote) {
    val colors = Ls.colors
    val dotColor = NotesTimelineLogic.parseHexColor(note.authorColor, colors.accent)
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dotColor))
        LsText(note.authorName, style = Ls.type.contLeft.copy(fontSize = 11.5.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        LsText(note.body, style = Ls.type.cardMeta.copy(fontSize = if (note.emoji) 15.sp else 11.5.sp), color = colors.soft, maxLines = 1)
    }
}

/**
 * Marquage interactif d'un segment directement au-dessus de la barre (`createMarkBar` dans `markbar.ts`) :
 * bande sur la frise avec poignées de début et fin glissables + popover (type, Début/Fin = ici, Envoyer).
 */
@Composable
internal fun BoxScope.MarkBarPopover(
    currentTimeSec: Double,
    durationSec: Double,
    onScrub: (Double) -> Unit,
    onSend: (SkipKind, MarkRange) -> Unit,
    onClose: () -> Unit,
) {
    val colors = Ls.colors
    var range by remember { mutableStateOf(MarkTool.initial(currentTimeSec, durationSec)) }
    var kind by remember { mutableStateOf(MarkTool.guess(range, durationSec)) }
    var userKind by remember { mutableStateOf(false) }

    fun updateRange(next: MarkRange) {
        range = next
        if (!userKind) kind = MarkTool.guess(next, durationSec)
    }

    Column(
        Modifier
            .align(Alignment.BottomCenter)
            .padding(horizontal = 24.dp, vertical = 126.dp)
            .widthIn(min = 360.dp, max = 460.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xF7110F18))
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown && ev.key == Key.Escape) { onClose(); true } else false
            }
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        MarkBarHeader(range)
        MarkBarRangeTrack(range, durationSec) { isStart, t ->
            val next = MarkTool.move(range, isStart, t, durationSec)
            updateRange(next)
            onScrub(if (isStart) next.start else next.end)
        }
        MarkBarKindChips(kind) { kind = it; userKind = true }
        MarkBarActionRow(
            valid = range.valid,
            onStartHere = { updateRange(MarkTool.move(range, true, currentTimeSec, durationSec)) },
            onEndHere = { updateRange(MarkTool.move(range, false, currentTimeSec, durationSec)) },
            onCancel = onClose,
            onSend = { if (range.valid) onSend(kind, range) },
        )
    }
}

@Composable
private fun MarkBarHeader(range: MarkRange) {
    val colors = Ls.colors
    val french = tx("fr", "en") == "fr"
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(tx("Segment", "Segment"), style = Ls.type.body15.copy(fontWeight = FontWeight.Bold), color = colors.soft)
        LsText("${EndTime.clock(range.start)} → ${EndTime.clock(range.end)}", style = Ls.type.body15.copy(fontWeight = FontWeight.ExtraBold), color = colors.text)
        Box(Modifier.weight(1f))
        LsText(MarkbarLogic.formatLength(range.end - range.start, french), style = Ls.type.cardMeta, color = colors.dim)
    }
}

@Composable
private fun MarkBarKindChips(selected: SkipKind, onPick: (SkipKind) -> Unit) {
    val p = PlayerTexts.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(SkipKind.Intro to p.intro, SkipKind.Recap to p.recap, SkipKind.Credits to p.credits).forEach { (k, label) ->
            LsChip(label, selected == k, { onPick(k) })
        }
    }
}

@Composable
private fun MarkBarActionRow(valid: Boolean, onStartHere: () -> Unit, onEndHere: () -> Unit, onCancel: () -> Unit, onSend: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsButton(tx("Début = ici", "Start = here"), onStartHere, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(tx("Fin = ici", "End = here"), onEndHere, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        Box(Modifier.weight(1f))
        LsButton(tx("Annuler", "Cancel"), onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(PlayerTexts.current.markSend, onSend, enabled = valid, size = LsButtonSize.Small)
    }
}

@Composable
private fun MarkBarRangeTrack(range: MarkRange, durationSec: Double, onMove: (Boolean, Double) -> Unit) {
    val colors = Ls.colors
    var wPx by remember { mutableFloatStateOf(1f) }
    val startFrac = if (durationSec > 0) (range.start / durationSec).toFloat().coerceIn(0f, 1f) else 0f
    val endFrac = if (durationSec > 0) (range.end / durationSec).toFloat().coerceIn(startFrac, 1f) else 0f
    Box(
        Modifier
            .fillMaxWidth()
            .height(28.dp)
            .onSizeChanged { wPx = it.width.toFloat().coerceAtLeast(1f) },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(colors.onMedia.copy(alpha = 0.2f)))
        Box(
            Modifier
                .offset { IntOffset((wPx * startFrac).roundToInt(), 0) }
                .width(with(LocalDensity.current) { ((endFrac - startFrac) * wPx).coerceAtLeast(6f).toDp() })
                .height(14.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(colors.accent.copy(alpha = 0.38f))
                .border(1.dp, colors.accent, RoundedCornerShape(4.dp)),
        )
        MarkDragHandle(startFrac, wPx, durationSec, isStart = true, onMove = onMove)
        MarkDragHandle(endFrac, wPx, durationSec, isStart = false, onMove = onMove)
    }
}

@Composable
private fun MarkDragHandle(fraction: Float, widthPx: Float, durationSec: Double, isStart: Boolean, onMove: (Boolean, Double) -> Unit) {
    val colors = Ls.colors
    val halfHandlePx = with(LocalDensity.current) { 12.dp.roundToPx() }
    Box(
        Modifier
            .offset { IntOffset((widthPx * fraction).roundToInt() - halfHandlePx, 0) }
            .size(width = 24.dp, height = 28.dp)
            .pointerInput(durationSec, isStart) {
                detectHorizontalDragGestures { change, dragAmount ->
                    change.consume()
                    if (durationSec <= 0 || widthPx <= 0f) return@detectHorizontalDragGestures
                    val cur = fraction * durationSec
                    onMove(isStart, cur + (dragAmount / widthPx) * durationSec)
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(width = 6.dp, height = 22.dp).clip(RoundedCornerShape(3.dp)).background(colors.accent))
    }
}
