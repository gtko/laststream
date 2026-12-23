package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.PlayRequest
import app.laststream.player.PlayerState
import app.laststream.player.VideoSurface
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx
import kotlin.math.roundToInt

/**
 * Hôte du mini-lecteur flottant (PiP interne, réf. `apps/web/src/player/miniview.ts`).
 * Affiche une miniature 16:9 aimantée aux 4 coins (ou barre pleine largeur sous 640 dp)
 * avec lecture continue, play/pause, agrandir et fermer.
 */
@Composable
fun MiniPlayerHost(
    state: MiniPlayerState,
    onExpand: (PlayRequest) -> Unit,
    modifier: Modifier = Modifier,
) {
    val session = state.active
    val visible = state.minimized && session != null
    AnimatedVisibility(
        visible = visible,
        modifier = modifier.fillMaxSize(),
        enter = fadeIn() + scaleIn(initialScale = 0.92f),
        exit = fadeOut() + scaleOut(targetScale = 0.92f),
    ) {
        val current = session ?: return@AnimatedVisibility
        val ps by current.engine.state.collectAsState()
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val density = LocalDensity.current
            val winW = maxWidth.value
            val winH = maxHeight.value
            val layout = remember(winW, winH, state.corner) { MiniPlayerLogic.layout(winW, winH, state.corner) }
            if (layout.bar) {
                MiniPlayerMobileBar(
                    session = current,
                    ps = ps,
                    onTogglePlay = { state.togglePlay() },
                    onExpand = { state.expand()?.let(onExpand) },
                    onClose = { state.close() },
                    modifier = Modifier.align(Alignment.BottomCenter),
                )
            } else {
                MiniPlayerDraggableCard(
                    session = current,
                    ps = ps,
                    layout = layout,
                    winW = winW,
                    winH = winH,
                    state = state,
                    onExpand = onExpand,
                )
            }
        }
    }
}

@Composable
private fun MiniPlayerDraggableCard(
    session: MiniPlayerSession,
    ps: PlayerState,
    layout: MiniLayout,
    winW: Float,
    winH: Float,
    state: MiniPlayerState,
    onExpand: (PlayRequest) -> Unit,
) {
    val density = LocalDensity.current
    var dragOffset by remember(layout.box) { mutableStateOf<Pair<Float, Float>?>(null) }
    val leftDp = dragOffset?.first ?: layout.box.left
    val topDp = dragOffset?.second ?: layout.box.top
    MiniPlayerFloatingCard(
        session = session,
        ps = ps,
        widthDp = layout.box.width,
        heightDp = layout.box.height,
        onTogglePlay = { state.togglePlay() },
        onExpand = { state.expand()?.let(onExpand) },
        onClose = { state.close() },
        modifier = Modifier
            .offset { with(density) { IntOffset(leftDp.dp.roundToPx(), topDp.dp.roundToPx()) } }
            .pointerInput(winW, winH, layout.box) {
                detectDragGestures(
                    onDragEnd = {
                        val pos = dragOffset ?: return@detectDragGestures
                        val cx = pos.first + layout.box.width / 2f
                        val cy = pos.second + layout.box.height / 2f
                        state.moveToCorner(MiniPlayerLogic.snapCorner(cx, cy, winW, winH))
                        dragOffset = null
                    },
                    onDragCancel = { dragOffset = null },
                ) { change, dragAmount ->
                    change.consume()
                    val cur = dragOffset ?: (layout.box.left to layout.box.top)
                    val clamped = MiniPlayerLogic.clampBox(
                        MiniRect(cur.first + dragAmount.x / density.density, cur.second + dragAmount.y / density.density, layout.box.width, layout.box.height),
                        winW,
                        winH,
                    )
                    dragOffset = clamped.left to clamped.top
                }
            },
    )
}

@Composable
private fun MiniPlayerFloatingCard(
    session: MiniPlayerSession,
    ps: PlayerState,
    widthDp: Float,
    heightDp: Float,
    onTogglePlay: () -> Unit,
    onExpand: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    val frac = if (ps.durationSec > 0) (ps.positionSec / ps.durationSec).toFloat().coerceIn(0f, 1f) else 0f
    Box(
        modifier
            .testTag("mini-player-card")
            .width(widthDp.dp)
            .height(heightDp.dp)
            .shadow(16.dp, shape)
            .clip(shape)
            .background(Color.Black)
            .border(1.dp, colors.onMedia.copy(alpha = 0.22f), shape),
    ) {
        VideoSurface(session.engine, Modifier.fillMaxSize())
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(listOf(Color(0x9909080E), Color.Transparent, Color(0xCC09080E))),
            ),
        )
        Row(
            Modifier.align(Alignment.TopEnd).padding(6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            PlayerButton(LsPlayerIcons.Full, tx("Agrandir", "Expand"), onExpand, size = 34.dp, iconSize = 18.dp, background = Color(0x88110F18))
            PlayerButton(LsIcons.Close, tx("Fermer", "Close"), onClose, size = 34.dp, iconSize = 18.dp, background = Color(0x88110F18))
        }
        Row(
            Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PlayerButton(
                if (ps.paused) LsPlayerIcons.Play else LsPlayerIcons.Pause,
                if (ps.paused) tx("Lecture", "Play") else tx("Pause", "Pause"),
                onTogglePlay,
                size = 36.dp,
                iconSize = 20.dp,
                background = Color(0x99110F18),
            )
            Column(Modifier.weight(1f)) {
                LsText(session.request.title.title, style = Ls.type.cardTitle.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                session.subtitle?.let {
                    LsText(it, style = Ls.type.cardMeta.copy(fontSize = 11.sp), color = colors.soft, maxLines = 1)
                }
            }
        }
        MiniProgressBar(frac, Modifier.align(Alignment.BottomStart))
    }
}

@Composable
private fun MiniPlayerMobileBar(
    session: MiniPlayerSession,
    ps: PlayerState,
    onTogglePlay: () -> Unit,
    onExpand: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val frac = if (ps.durationSec > 0) (ps.positionSec / ps.durationSec).toFloat().coerceIn(0f, 1f) else 0f
    Box(
        modifier
            .testTag("mini-player-bar")
            .fillMaxWidth()
            .height(MiniPlayerLogic.BAR_HEIGHT.dp)
            .background(colors.surface)
            .border(1.dp, colors.line2),
    ) {
        Row(
            Modifier.fillMaxSize().padding(end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.fillMaxHeight().aspectRatio(16f / 9f).background(Color.Black)) {
                VideoSurface(session.engine, Modifier.fillMaxSize())
            }
            Column(Modifier.weight(1f)) {
                LsText(session.request.title.title, style = Ls.type.cardTitle.copy(fontSize = 13.5.sp), color = colors.text, maxLines = 1)
                session.subtitle?.let { LsText(it, style = Ls.type.cardMeta.copy(fontSize = 11.5.sp), color = colors.soft, maxLines = 1) }
            }
            PlayerButton(
                if (ps.paused) LsPlayerIcons.Play else LsPlayerIcons.Pause,
                if (ps.paused) tx("Lecture", "Play") else tx("Pause", "Pause"),
                onTogglePlay,
                size = 38.dp,
                iconSize = 20.dp,
            )
            PlayerButton(LsPlayerIcons.Full, tx("Agrandir", "Expand"), onExpand, size = 38.dp, iconSize = 18.dp)
            PlayerButton(LsIcons.Close, tx("Fermer", "Close"), onClose, size = 38.dp, iconSize = 18.dp)
        }
        MiniProgressBar(frac, Modifier.align(Alignment.BottomStart))
    }
}

@Composable
private fun MiniProgressBar(fraction: Float, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    Box(modifier.fillMaxWidth().height(3.dp).background(colors.onMedia.copy(alpha = 0.22f))) {
        Box(Modifier.fillMaxWidth(fraction).height(3.dp).background(colors.accent))
    }
}
