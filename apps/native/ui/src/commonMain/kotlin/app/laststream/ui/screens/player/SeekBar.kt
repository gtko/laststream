package app.laststream.ui.screens.player

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.FriendNote
import app.laststream.core.model.SkipKind
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.EndTime

/**
 * Barre de position (`.lp-seek`, player.css + player-ui.css + chapters.css) : lu = accent, tampon = clair 30 %, reste =
 * clair 15 %. Les segments (intro, récap, générique) sont de fins repères AU-DESSUS de la barre ; les débuts de chapitres,
 * de fines coupures sombres ; les réactions des amis, des pastilles à leur couleur. Survol : piste de 8 dp, pastille, et
 * cadre d'aperçu (heure, chapitre ou segment, réplique) avec le chapitre éclairé. La position n'est lue qu'au dessin.
 */
@Composable
internal fun SeekBar(
    state: State<PlayerState>,
    onSeek: (Double) -> Unit,
    modifier: Modifier = Modifier,
    focusRequester: FocusRequester? = null,
    marks: () -> List<SeekMark> = { emptyList() },
    labelAt: (Float) -> SeekLabel = { SeekLabel(null, null) },
    notes: () -> List<FriendNote> = { emptyList() },
) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val remote = Ls.input.isRemote
    val reduced = Ls.perf.reducedMotion
    val report = LocalPlayerFocus.current
    val source = remember { MutableInteractionSource() }
    val g = remember { SeekGesture() }
    var focused by remember { mutableStateOf(false) }
    val lit = g.lit(focused, remote)
    val trackH by animateDpAsState(if (lit) 8.dp else 5.dp, LsMotion.tween(120, LsEasing.Standard, reduced = reduced), label = "seekH")
    val thumb by animateFloatAsState(SeekHover.thumbScale(lit, metrics.isTv && focused), LsMotion.tween(120, LsEasing.Standard, reduced = reduced), label = "seekThumb")
    val label = g.label(labelAt)
    val paint = SeekPaint(colors.accent, colors.onMedia, colors.text, colors.bg)
    val ring = SeekRing.of(metrics.isTv, focused && remote)
    Box(
        modifier
            .fillMaxWidth()
            .height(28.dp)
            .onSizeChanged { g.widthPx = it.width.toFloat().coerceAtLeast(1f) }
            .ring(LsRings.control(), 6.dp) { if (ring.key) 1f else 0f }
            .optionalFocus(focusRequester)
            .onFocusChanged { focused = it.isFocused; if (it.isFocused) report(PlayerRemote.Focus.Seek) }
            .focusable(interactionSource = source)
            .hoverable(source)
            .seekGestures(g) { onSeek(it * state.value.durationSec) }
            .drawBehind {
                val st = state.value
                val played = SeekHover.played(st.positionSec, st.durationSec, g.drag)
                drawTrack(paint, trackH.toPx(), played, SeekHover.buffered(st.positionSec, st.bufferedAheadSec, st.durationSec), marks(), label, ring.tv, thumb)
            },
    ) {
        SeekOverlay(g, label, state, notes, metrics.device == LsDevice.Desktop)
    }
}

@Composable
private fun BoxScope.SeekOverlay(g: SeekGesture, label: SeekLabel?, state: State<PlayerState>, notes: () -> List<FriendNote>, desktop: Boolean) {
    NoteMarkers(notes, state, g.widthPx)
    if (label != null && g.showsHover(desktop)) HoverBox(g.at, g.at * state.value.durationSec, label, g.widthPx)
}

private class SeekRing(val tv: Boolean, val key: Boolean) {
    companion object {
        fun of(isTv: Boolean, remoteFocus: Boolean) = SeekRing(tv = isTv && remoteFocus, key = !isTv && remoteFocus)
    }
}

private fun Modifier.optionalFocus(fr: FocusRequester?): Modifier = if (fr != null) focusRequester(fr) else this

/** Survol et glisser de la barre : fraction survolée, fraction glissée (−1 hors geste), largeur. */
@Stable
internal class SeekGesture {
    var hovered by mutableStateOf(false)
    var drag by mutableFloatStateOf(-1f)
    var hoverAt by mutableFloatStateOf(-1f)
    var widthPx by mutableFloatStateOf(1f)
    val active: Boolean get() = hovered || drag >= 0f
    val at: Float get() = if (drag >= 0f) drag else hoverAt
    fun lit(focused: Boolean, remote: Boolean): Boolean = active || (focused && remote)
    fun label(labelAt: (Float) -> SeekLabel): SeekLabel? = at.takeIf { it >= 0f }?.let(labelAt)
    fun frac(x: Float): Float = (x / widthPx).coerceIn(0f, 1f)
    fun hover(x: Float?) { hovered = x != null; hoverAt = x?.let(::frac) ?: -1f }
    /** Cadre d'aperçu : au survol sur bureau, pendant un glisser partout. */
    fun showsHover(desktop: Boolean): Boolean = desktop || drag >= 0f
}

private fun Modifier.seekGestures(g: SeekGesture, seek: (Float) -> Unit): Modifier = this
    .pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) {
                val e = awaitPointerEvent()
                when (e.type) {
                    PointerEventType.Enter, PointerEventType.Move -> g.hover(e.changes.first().position.x)
                    PointerEventType.Exit -> g.hover(null)
                }
            }
        }
    }
    .pointerInput(Unit) { detectTapGestures { o -> seek(g.frac(o.x)) } }
    .pointerInput(Unit) {
        detectHorizontalDragGestures(
            onDragStart = { o -> g.drag = g.frac(o.x) },
            onDragEnd = { seek(g.drag); g.drag = -1f },
            onDragCancel = { g.drag = -1f },
        ) { change, _ -> g.drag = g.frac(change.position.x) }
    }

/** Couleurs de la barre, lues une fois par composition. */
internal class SeekPaint(val accent: Color, val onMedia: Color, val thumb: Color, val bg: Color)

private val CUT = Color(0xEB06060A)

/** Piste, tampon, lu, repères au-dessus, coupures de chapitres, chapitre survolé, pastille. */
internal fun DrawScope.drawTrack(p: SeekPaint, h: Float, played: Float, buffered: Float, marks: List<SeekMark>, hover: SeekLabel?, tvFocus: Boolean, thumb: Float) {
    val top = (size.height - h) / 2f
    val r = CornerRadius(h / 2f)
    if (tvFocus) {
        val o = 3.dp.toPx()
        drawRoundRect(p.accent, Offset(-o, top - o), Size(size.width + 2 * o, h + 2 * o), CornerRadius(h / 2f + o))
    }
    drawRoundRect(p.onMedia.copy(alpha = 0.15f), Offset(0f, top), Size(size.width, h), r)
    if (buffered > 0f) drawRoundRect(p.onMedia.copy(alpha = 0.3f), Offset(0f, top), Size(size.width * buffered, h), r)
    if (played > 0f) drawRoundRect(p.accent, Offset(0f, top), Size(size.width * played, h), r)
    for (m in marks) {
        if (m.kind == null) {
            val w = 3.dp.toPx()
            drawRect(CUT, Offset(size.width * m.from - w / 2, top - 1.dp.toPx()), Size(w, h + 2.dp.toPx()))
        } else {
            // Repère fin au-dessus de la barre (`.lp-marks` : top −9 px, 3 px de haut).
            val a = if (m.kind == SkipKind.Credits || m.kind == SkipKind.PostCredits) 0.4f else 0.7f
            drawRoundRect(p.onMedia.copy(alpha = a), Offset(size.width * m.from, top - 9.dp.toPx()), Size((size.width * (m.to - m.from)).coerceAtLeast(2f), 3.dp.toPx()), CornerRadius(2.dp.toPx()))
        }
    }
    if (hover != null && hover.to > hover.from) {
        val o = 2.dp.toPx()
        drawRoundRect(p.onMedia.copy(alpha = 0.22f), Offset(size.width * hover.from, top - o), Size(size.width * (hover.to - hover.from), h + 2 * o), CornerRadius(3.dp.toPx()))
    }
    if (thumb > 0f) {
        drawCircle(p.bg.copy(alpha = 0.5f), radius = 8.5.dp.toPx() * thumb, center = Offset(size.width * played, size.height / 2f + 1.dp.toPx()))
        drawCircle(p.thumb, radius = 7.5.dp.toPx() * thumb, center = Offset(size.width * played, size.height / 2f))
    }
}

/** Cadre d'aperçu (`.lp-hover`) : heure, nom du chapitre ou du segment, réplique ; centré sur le pointeur, borné. */
@Composable
private fun BoxScope.HoverBox(f: Float, timeSec: Double, label: SeekLabel, widthPx: Float) {
    val colors = Ls.colors
    val density = LocalDensity.current
    var boxW by remember { mutableIntStateOf(0) }
    val x = SeekHover.clampX(widthPx * f, widthPx, boxW.toFloat()) - boxW / 2f
    Column(
        Modifier
            .align(Alignment.BottomStart)
            .offset { IntOffset(x.toInt(), -with(density) { 30.dp.roundToPx() }) }
            .onSizeChanged { boxW = it.width }
            .widthIn(max = 256.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(colors.bg.copy(alpha = 0.92f))
            .border(1.dp, colors.line2, RoundedCornerShape(10.dp))
            .padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LsText(EndTime.clock(timeSec), Modifier.padding(horizontal = 6.dp), style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        label.name?.let { LsText(it, Modifier.padding(start = 6.dp, end = 6.dp, bottom = 2.dp), style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.55.sp), color = colors.accent, uppercase = true, maxLines = 1) }
        label.quote?.let { LsText("« $it »", Modifier.padding(start = 8.dp, end = 8.dp, bottom = 4.dp), style = Ls.type.contLeft.copy(fontSize = 12.sp, fontStyle = FontStyle.Italic), color = colors.onMedia.copy(alpha = 0.72f), maxLines = 3) }
    }
}
