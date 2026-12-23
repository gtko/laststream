package app.laststream.ui.screens.player

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.systemNowMillis
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.RingStyle
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.detail.utcOffsetMinutes

/** Signale à l'écran où est la sélection (télécommande) : barre de progression ou bouton. */
internal val LocalPlayerFocus = staticCompositionLocalOf<(PlayerRemote.Focus) -> Unit> { {} }

/** Anneau des commandes du lecteur : TV 3 dp accent à 3 dp (lecteur web en mode TV), sinon celui des boutons. */
@Composable
internal fun playerRing(): RingStyle {
    val m = Ls.metrics
    return if (m.isTv) RingStyle(Ls.colors.accent, 3.dp, 3.dp) else LsRings.control()
}

/**
 * Bouton rond du lecteur (`.lp-btn`, 48 dp) : transparent, voile clair au survol et au focus ; en TV, anneau accent et
 * ×1,08 à la sélection.
 */
@Composable
internal fun PlayerButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    iconSize: Dp = 24.dp,
    active: Boolean = false,
    background: Color = Color.Transparent,
    bordered: Boolean = false,
    focusRequester: FocusRequester? = null,
) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val reduced = Ls.perf.reducedMotion
    val report = LocalPlayerFocus.current
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val bg by animateColorAsState(if (lit) colors.onMedia.copy(alpha = 0.16f) else background, LsMotion.tween(180, LsEasing.Standard, reduced = reduced), label = "lpBtn")
    val scale by animateFloatAsState(if (i.state.ringVisible && metrics.isTv) 1.08f else 1f, LsMotion.tween(150, LsEasing.Standard, reduced = reduced), label = "lpBtnScale")
    val ringStyle = playerRing()
    Box(
        modifier
            .size(size)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(ringStyle, size / 2) { if (i.state.ringVisible) 1f else 0f }
            .clip(CircleShape)
            .background(bg)
            .then(if (bordered) Modifier.border(1.dp, colors.onMedia.copy(alpha = 0.16f), CircleShape) else Modifier)
            .onFocusChanged { if (it.isFocused) report(PlayerRemote.Focus.Control) }
            .lsClickable(i, onClick, label = label, focusRequester = focusRequester),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(icon, tint = if (active) colors.accent else colors.text, size = iconSize, contentDescription = label)
    }
}

/** Largeur en dp d'un [PlayerTextButton] sans libellé (comme un bouton rond), et espace avant son libellé. */
internal const val PLAYER_TEXT_BUTTON_ICON = 48
internal const val PLAYER_TEXT_BUTTON_GAP = 8

@Composable
internal fun playerTextStyle() = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold)

/** Bouton texte du lecteur (`.lp-tbtn`) : icône et libellé (masqué quand la place manque, [PlayerBarFit]). */
@Composable
internal fun PlayerTextButton(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, active: Boolean = false, showLabel: Boolean = true) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val reduced = Ls.perf.reducedMotion
    val report = LocalPlayerFocus.current
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible || active
    val bg by animateColorAsState(if (lit) colors.onMedia.copy(alpha = 0.14f) else Color.Transparent, LsMotion.tween(180, LsEasing.Standard, reduced = reduced), label = "lpTbtn")
    val scale by animateFloatAsState(if (i.state.ringVisible && metrics.isTv) 1.08f else 1f, LsMotion.tween(150, LsEasing.Standard, reduced = reduced), label = "lpTbtnScale")
    val fg = if (active) colors.accent else colors.text
    Row(
        modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(playerRing(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .onFocusChanged { if (it.isFocused) report(PlayerRemote.Focus.Control) }
            .lsClickable(i, onClick, label = label)
            .defaultMinSize(minWidth = 44.dp, minHeight = 44.dp)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        LsIcon(icon, tint = fg, size = 24.dp, contentDescription = if (showLabel) null else label)
        if (showLabel) LsText(label, style = playerTextStyle(), color = fg, maxLines = 1)
    }
}

/**
 * Barre de position (`.lp-seek`) : lu = accent, tampon = clair 34 %, reste = clair 24 %. La position est lue au dessin
 * seulement (aucune recomposition par tic). Survol ou focus : piste de 8 dp et pastille ; TV : contour accent.
 * Clic ou glisser : saut. Les flèches (±10 s) sont gérées par l'écran.
 */
@Composable
internal fun SeekBar(
    state: State<PlayerState>,
    onSeek: (Double) -> Unit,
    modifier: Modifier = Modifier,
    focusRequester: FocusRequester? = null,
    marks: () -> List<SeekMark> = { emptyList() },
    chapters: () -> List<AutoChapter> = { emptyList() },
    noteClusters: () -> List<NoteCluster> = { emptyList() },
    antiSpoiler: Boolean = false,
    thumbnailUrl: String? = null,
) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val input = Ls.input
    val reduced = Ls.perf.reducedMotion
    val french = tx("fr", "en") == "fr"
    val report = LocalPlayerFocus.current
    val source = remember { MutableInteractionSource() }
    var focused by remember { mutableStateOf(false) }
    var hovered by remember { mutableStateOf(false) }
    var drag by remember { mutableFloatStateOf(-1f) }
    var hoverAt by remember { mutableFloatStateOf(-1f) }
    var widthPx by remember { mutableFloatStateOf(1f) }
    val lit = hovered || (focused && input.isRemote) || drag >= 0f
    val trackH by animateDpAsState(if (lit) 8.dp else 5.dp, LsMotion.tween(120, LsEasing.Standard, reduced = reduced), label = "seekH")
    val thumb by animateFloatAsState(if (!lit) 0f else if (metrics.isTv && focused) 1.5f else 1f, LsMotion.tween(120, LsEasing.Standard, reduced = reduced), label = "seekThumb")
    val accent = colors.accent
    val rest = colors.onMedia.copy(alpha = 0.15f)
    val buf = colors.onMedia.copy(alpha = 0.30f)
    val thumbColor = colors.text
    val thumbShadow = colors.shade.copy(alpha = 0.45f)
    val markColor = colors.onMedia.copy(alpha = 0.70f)
    val notchColor = colors.shade.copy(alpha = 0.85f)
    val chapHighlight = colors.onMedia.copy(alpha = 0.28f)
    val dotBorder = colors.bg.copy(alpha = 0.92f)
    val tvFocus = metrics.isTv && focused && input.isRemote
    val keyRing = !metrics.isTv && focused && input.isRemote
    val ringStyle = LsRings.control()
    val activeFrac = if (drag >= 0f) drag else hoverAt
    val hoverInfo = if (activeFrac >= 0f && (drag >= 0f || metrics.device == LsDevice.Desktop)) {
        MarkbarLogic.hoverInfo(
            fraction = activeFrac,
            durationSec = state.value.durationSec,
            marks = marks(),
            chapters = chapters(),
            noteClusters = noteClusters(),
            currentPosSec = state.value.positionSec,
            antiSpoiler = antiSpoiler,
            french = french,
        )
    } else null
    Box(
        modifier
            .fillMaxWidth()
            .height(28.dp)
            .onSizeChanged { widthPx = it.width.toFloat().coerceAtLeast(1f) }
            .ring(ringStyle, 6.dp) { if (keyRing) 1f else 0f }
            .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) report(PlayerRemote.Focus.Seek)
            }
            .navLeaf()
            .focusable(interactionSource = source)
            .hoverable(source)
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        val e = awaitPointerEvent()
                        when (e.type) {
                            PointerEventType.Enter, PointerEventType.Move -> {
                                hovered = true
                                hoverAt = (e.changes.first().position.x / widthPx).coerceIn(0f, 1f)
                            }
                            PointerEventType.Exit -> { hovered = false; hoverAt = -1f }
                        }
                    }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures { o -> onSeek((o.x / widthPx).coerceIn(0f, 1f) * state.value.durationSec) }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures(
                    onDragStart = { o -> drag = (o.x / widthPx).coerceIn(0f, 1f) },
                    onDragEnd = { onSeek(drag * state.value.durationSec); drag = -1f },
                    onDragCancel = { drag = -1f },
                ) { change, _ -> drag = (change.position.x / widthPx).coerceIn(0f, 1f) }
            }
            .drawBehind {
                val st = state.value
                val d = st.durationSec
                val h = trackH.toPx()
                val top = (size.height - h) / 2f
                val r = CornerRadius(h / 2f)
                val played = if (drag >= 0f) drag else if (d > 0) (st.positionSec / d).toFloat().coerceIn(0f, 1f) else 0f
                val buffered = if (d > 0) ((st.positionSec + st.bufferedAheadSec) / d).toFloat().coerceIn(0f, 1f) else 0f
                if (tvFocus) {
                    val o = 3.dp.toPx()
                    drawRoundRect(accent, Offset(-o, top - o), Size(size.width + 2 * o, h + 2 * o), CornerRadius(h / 2f + o))
                }
                drawRoundRect(rest, Offset(0f, top), Size(size.width, h), r)
                if (buffered > 0f) drawRoundRect(buf, Offset(0f, top), Size(size.width * buffered, h), r)
                if (played > 0f) drawRoundRect(accent, Offset(0f, top), Size(size.width * played, h), r)
                drawHoveredChapter(hoverInfo?.hoveredChapter, d, top, h, chapHighlight)
                drawSeekMarks(marks(), top, h, markColor, notchColor)
                drawSeekNoteDots(noteClusters(), st.positionSec, antiSpoiler, dotBorder, accent)
                if (thumb > 0f) {
                    val cx = size.width * played
                    val cy = size.height / 2f
                    val rThumb = 7.5.dp.toPx() * thumb
                    drawCircle(thumbShadow, radius = rThumb + 2.dp.toPx(), center = Offset(cx, cy + 1.dp.toPx()))
                    drawCircle(thumbColor, radius = rThumb, center = Offset(cx, cy))
                }
            },
    ) {
        if (hoverInfo != null) {
            ScrubThumbPreview(
                info = hoverInfo,
                cursorPx = widthPx * activeFrac,
                barWidthPx = widthPx,
                thumbnailUrl = thumbnailUrl,
                videoWidth = state.value.videoWidth,
                videoHeight = state.value.videoHeight,
            )
        }
    }
}

/** Temps « 12:03 / 1:58:00 » (ou restant « −1:45:57 ») : recomposé une fois par seconde au plus. */
@Composable
internal fun TimeLabel(state: State<PlayerState>, remaining: Boolean, onToggle: () -> Unit) {
    val pos by remember { derivedStateOf { state.value.positionSec.toLong() } }
    val dur by remember { derivedStateOf { state.value.durationSec.toLong() } }
    val text = if (remaining) "−" + EndTime.clock((dur - pos).toDouble()) else EndTime.clock(pos.toDouble()) + " / " + EndTime.clock(dur.toDouble())
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    Box(
        Modifier
            .ring(playerRing(), 8.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(8.dp))
            .background(if (lit) colors.onMedia.copy(alpha = 0.12f) else Color.Transparent)
            .lsClickable(i, onToggle, label = tx("Temps écoulé / restant", "Elapsed / remaining time"), focusable = false)
            .padding(horizontal = 8.dp, vertical = 6.dp),
    ) {
        LsText(text, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = if (lit) colors.text else colors.soft, maxLines = 1)
    }
}

/** Heure de fin « Fin à 22 h 10 » (`.lp-ends`) : recalculée à la minute de lecture. */
@Composable
internal fun EndsLabel(state: State<PlayerState>) {
    val leftMin by remember { derivedStateOf { val s = state.value; if (s.durationSec >= 60) ((s.durationSec - s.positionSec) / s.speed / 60).toLong() else -1L } }
    if (leftMin < 0) return
    val now = systemNowMillis()
    val at = EndTime.clockAt(EndTime.endsAt(now, leftMin * 60.0), utcOffsetMinutes(now))
    LsText(tx("Fin à $at", "Ends at $at"), Modifier.padding(horizontal = 2.dp, vertical = 6.dp), style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = Ls.colors.muted, maxLines = 1)
}

/** Volume (bureau) : couper le son, réglette qui s'ouvre au survol (`.lp-vol`). */
@Composable
internal fun VolumeControl(state: State<PlayerState>, onMute: (Boolean) -> Unit, onVolume: (Int) -> Unit) {
    val colors = Ls.colors
    val reduced = Ls.perf.reducedMotion
    val muted by remember { derivedStateOf { state.value.muted || state.value.volume == 0 } }
    val source = remember { MutableInteractionSource() }
    var hovered by remember { mutableStateOf(false) }
    val open by animateFloatAsState(if (hovered) 1f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "vol")
    var widthPx by remember { mutableFloatStateOf(1f) }
    Row(
        Modifier.hoverable(source).pointerInput(Unit) {
            awaitPointerEventScope {
                while (true) {
                    val e = awaitPointerEvent()
                    if (e.type == PointerEventType.Enter) hovered = true
                    if (e.type == PointerEventType.Exit) hovered = false
                }
            }
        },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlayerButton(if (muted) app.laststream.ui.design.LsPlayerIcons.Mute else app.laststream.ui.design.LsPlayerIcons.Volume, tx("Couper le son (M)", "Mute (M)"), { onMute(!muted) })
        if (open > 0f) {
            val accent = colors.accent
            val track = colors.onMedia.copy(alpha = 0.24f)
            val knob = colors.text
            Box(
                Modifier
                    .padding(start = 4.dp * open, end = 8.dp * open)
                    .width(96.dp * open)
                    .height(24.dp)
                    .graphicsLayer { alpha = open }
                    .onSizeChanged { widthPx = it.width.toFloat().coerceAtLeast(1f) }
                    .pointerInput(Unit) { detectTapGestures { o -> onVolume(((o.x / widthPx) * 100).toInt().coerceIn(0, 100)) } }
                    .pointerInput(Unit) {
                        detectHorizontalDragGestures { change, _ -> onVolume(((change.position.x / widthPx) * 100).toInt().coerceIn(0, 100)) }
                    }
                    .drawBehind {
                        val st = state.value
                        val f = if (st.muted) 0f else st.volume / 100f
                        val h = 4.dp.toPx()
                        val top = (size.height - h) / 2
                        drawRoundRect(track, Offset(0f, top), Size(size.width, h), CornerRadius(h / 2))
                        drawRoundRect(accent, Offset(0f, top), Size(size.width * f, h), CornerRadius(h / 2))
                        drawCircle(knob, 6.dp.toPx(), Offset(size.width * f, size.height / 2))
                    },
            )
        }
    }
}
