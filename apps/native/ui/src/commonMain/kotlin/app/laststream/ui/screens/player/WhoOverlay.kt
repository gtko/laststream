package app.laststream.ui.screens.player

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.CastMember
import app.laststream.core.model.DetectedFace
import app.laststream.core.model.WhoAiAnswer
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private val TagBg = Color(0xFF0E0E12)
private val PendingBg = Color(0xFF0C0C10)

private class FaceLockMotion(
    val boxScale: Animatable<Float, *>,
    val boxAlpha: Animatable<Float, *>,
    val ringScale: Animatable<Float, *>,
    val ringAlpha: Animatable<Float, *>,
)

/**
 * Calque interactif « Qui est à l'écran ? » posé sur l'image en pause (parité `whoView.ts` + `player-who.css`) :
 * - cadres par visage (`2dp` blanc pour connu, `2dp` pointillé pour non identifié, `3dp` accent + halo pour sélectionné) ;
 * - animation de verrouillage (`1.32 -> 0.97 -> 1.0`) + anneau accent qui s'éteint à l'identification ;
 * - coins de visée + ligne de balayage pendant l'interrogation IA (`.lp-who-aim` / `.lp-who-aim-line`) ;
 * - étiquette centrée au pixel près sous (ou au-dessus) du cadre ;
 * - pastille discrète en haut à gauche pendant l'analyse automatique (`.lp-who.is-pending`).
 */
@Composable
internal fun WhoVideoOverlay(
    ps: State<PlayerState>,
    who: WhoController,
    panelOpen: Boolean,
    whoPanelOpen: Boolean,
    onSelectFace: (Int) -> Unit,
    modifier: Modifier = Modifier,
    cast: List<CastMember> = emptyList(),
) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    val showFaces = paused && who.faces.isNotEmpty() && (!panelOpen || whoPanelOpen)
    val showPending = paused && who.scanning && !whoPanelOpen && !panelOpen
    val hasCastPhotos = remember(cast) { cast.any { !it.photoUrl.isNullOrBlank() } }

    BoxWithConstraints(modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val containerW = with(density) { maxWidth.toPx() }
        val containerH = with(density) { maxHeight.toPx() }
        val videoW by remember { derivedStateOf { who.frame?.width?.takeIf { it > 0 } ?: ps.value.videoWidth } }
        val videoH by remember { derivedStateOf { who.frame?.height?.takeIf { it > 0 } ?: ps.value.videoHeight } }

        AnimatedVisibility(showFaces, enter = fadeIn(tween(200)), exit = fadeOut(tween(150))) {
            WhoFacesLayer(who, videoW, videoH, containerW, containerH, whoPanelOpen, onSelectFace)
        }
        AnimatedVisibility(
            showPending,
            modifier = if (hasCastPhotos) {
                Modifier.align(Alignment.CenterStart).padding(start = 16.dp)
            } else {
                Modifier.align(Alignment.TopStart).padding(start = 16.dp, top = 76.dp)
            },
            enter = fadeIn(tween(200)),
            exit = fadeOut(tween(150)),
        ) {
            val label = who.status ?: PlayerTexts.current.whoScanning
            if (hasCastPhotos) WhoSideScanCard(cast, label) else WhoPendingBadge(label)
        }
    }
}

@Composable
private fun WhoFacesLayer(
    who: WhoController,
    videoW: Int,
    videoH: Int,
    containerW: Float,
    containerH: Float,
    whoPanelOpen: Boolean,
    onSelectFace: (Int) -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        who.faces.forEachIndexed { index, face ->
            val rect = WhoOverlayGeometry.mapFaceToScreen(face.box, videoW, videoH, containerW, containerH)
            if (rect.width >= 16f && rect.height >= 16f) {
                val identified = who.identifiedByFace[index]
                val selected = index == who.selectedFace && (whoPanelOpen || identified != null)
                WhoFaceMarker(
                    index = index,
                    face = face,
                    rect = rect,
                    selected = selected,
                    scanning = selected && who.aiLoading,
                    identified = identified,
                    containerWidthPx = containerW,
                    containerHeightPx = containerH,
                    onHover = { if (whoPanelOpen && !selected) who.selectFace(index) },
                    onClick = { onSelectFace(index) },
                )
            }
        }
    }
}

@Composable
private fun rememberFaceLockMotion(index: Int, isKnown: Boolean): FaceLockMotion {
    val motion = remember(index) {
        FaceLockMotion(Animatable(0.96f), Animatable(0f), Animatable(1f), Animatable(0f))
    }
    LaunchedEffect(index) {
        delay(index * 110L)
        launch { motion.boxAlpha.animateTo(1f, tween(320, easing = FastOutSlowInEasing)) }
        motion.boxScale.animateTo(1f, tween(350, easing = FastOutSlowInEasing))
    }
    LaunchedEffect(isKnown) {
        if (!isKnown) return@LaunchedEffect
        motion.boxAlpha.snapTo(1f)
        launch {
            motion.boxScale.snapTo(1.32f)
            motion.boxScale.animateTo(
                1f,
                keyframes {
                    durationMillis = 580
                    0.97f at 350 using FastOutSlowInEasing
                    1f at 580
                },
            )
        }
        motion.ringScale.snapTo(1f)
        motion.ringAlpha.snapTo(0.9f)
        launch { motion.ringScale.animateTo(1.25f, tween(850, easing = FastOutSlowInEasing)) }
        motion.ringAlpha.animateTo(0f, tween(850, easing = FastOutSlowInEasing))
    }
    return motion
}

@Composable
private fun WhoFaceMarker(
    index: Int,
    face: DetectedFace,
    rect: ScreenFaceRect,
    selected: Boolean,
    scanning: Boolean,
    identified: WhoAiAnswer?,
    containerWidthPx: Float,
    containerHeightPx: Float,
    onHover: () -> Unit,
    onClick: () -> Unit,
) {
    val actorName = identified?.actor?.name?.takeIf { it.isNotBlank() }
    val isKnown = actorName != null
    val desc = actorName ?: tx("Visage ${index + 1}, voir le détail", "Face ${index + 1}, view details")
    val motion = rememberFaceLockMotion(index, isKnown)

    WhoFaceFrameBox(rect, selected, isKnown, scanning, desc, motion, onHover, onClick)
    WhoFaceTag(
        title = actorName ?: buildFaceTag(index, face.upsideDown, selected),
        subtitle = faceTagSubtitle(identified, selected),
        accentSubtitle = selected && actorName == null,
        selected = selected,
        rect = rect,
        containerWidthPx = containerWidthPx,
        containerHeightPx = containerHeightPx,
        onClick = onClick,
    )
}

@Composable
private fun WhoFaceFrameBox(
    rect: ScreenFaceRect,
    selected: Boolean,
    isKnown: Boolean,
    scanning: Boolean,
    desc: String,
    motion: FaceLockMotion,
    onHover: () -> Unit,
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val density = LocalDensity.current
    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    LaunchedEffect(hovered) { if (hovered) onHover() }

    val targetBorder = when {
        selected || hovered -> colors.accent
        isKnown -> colors.onMedia
        else -> colors.onMedia.copy(alpha = 0.72f)
    }
    val borderColor by animateColorAsState(targetBorder, tween(150), label = "faceBorder")
    val radiusPx = with(density) { 14.dp.toPx() }
    val strokePx = with(density) { (if (selected) 3.dp else 2.dp).toPx() }
    val dashed = !isKnown && !selected && !hovered

    Box(
        Modifier
            .offset { IntOffset(rect.left.roundToInt(), rect.top.roundToInt()) }
            .size(with(density) { rect.width.toDp() }, with(density) { rect.height.toDp() })
            .graphicsLayer { scaleX = motion.boxScale.value; scaleY = motion.boxScale.value; alpha = motion.boxAlpha.value }
            .drawBehind {
                drawFaceFrame(borderColor, colors.accent, colors.shade, radiusPx, strokePx, selected, isKnown, dashed)
                drawLockPulseRing(colors.accent, radiusPx, motion.ringScale.value, motion.ringAlpha.value)
            }
            .hoverable(interaction)
            .semantics { contentDescription = desc }
            .navLeaf()
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
    ) {
        if (scanning) WhoFaceAimOverlay(accent = colors.accent)
    }
}

private fun DrawScope.drawLockPulseRing(accent: Color, radiusPx: Float, scale: Float, alpha: Float) {
    if (alpha <= 0.01f) return
    val rw = size.width * scale
    val rh = size.height * scale
    drawRoundRect(
        color = accent.copy(alpha = alpha),
        topLeft = Offset((size.width - rw) / 2f, (size.height - rh) / 2f),
        size = Size(rw, rh),
        cornerRadius = CornerRadius(radiusPx + 2f, radiusPx + 2f),
        style = Stroke(width = 2.dp.toPx()),
    )
}

private fun faceTagSubtitle(identified: WhoAiAnswer?, selected: Boolean): String {
    val role = identified?.character?.name?.takeIf { it.isNotBlank() }
    if (role != null) return role
    return if (selected) "✦ ${PlayerTexts.current.whoAskAi}" else tx("Cliquer pour identifier", "Click to identify")
}

@Composable
private fun WhoFaceTag(
    title: String,
    subtitle: String,
    accentSubtitle: Boolean,
    selected: Boolean,
    rect: ScreenFaceRect,
    containerWidthPx: Float,
    containerHeightPx: Float,
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val density = LocalDensity.current
    val tagGapPx = with(density) { 8.dp.toPx() }
    val shape = RoundedCornerShape(12.dp)

    Column(
        Modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
                val (left, top) = WhoOverlayGeometry.placeTag(
                    rect = rect,
                    tagWidth = placeable.width.toFloat(),
                    tagHeight = placeable.height.toFloat(),
                    gapPx = tagGapPx,
                    containerWidth = containerWidthPx,
                    containerHeight = containerHeightPx,
                )
                layout(placeable.width, placeable.height) {
                    placeable.placeRelative(left.roundToInt(), top.roundToInt())
                }
            }
            .widthIn(min = 120.dp, max = 220.dp)
            .clip(shape)
            .background(TagBg.copy(alpha = if (selected) 0.97f else 0.94f))
            .border(1.dp, if (selected) colors.accent else colors.onMedia.copy(alpha = 0.10f), shape)
            .navLeaf()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        LsText(
            text = title,
            style = Ls.type.cardTitle.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center),
            color = colors.onMedia,
            maxLines = 1,
        )
        LsText(
            text = subtitle,
            style = Ls.type.cardMeta.copy(fontSize = 12.sp, textAlign = TextAlign.Center),
            color = if (accentSubtitle) colors.accent else colors.onMedia.copy(alpha = 0.82f),
            maxLines = 1,
        )
    }
}

private fun buildFaceTag(index: Int, upsideDown: Boolean, selected: Boolean): String {
    val base = if (selected) tx("Visage #${index + 1}", "Face #${index + 1}") else tx("Non identifié", "Unidentified")
    return if (upsideDown) "$base · 180°" else base
}

@Composable
private fun WhoSideScanCard(cast: List<CastMember>, label: String) {
    val colors = Ls.colors
    Column(
        Modifier
            .width(184.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(PendingBg.copy(alpha = 0.92f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.12f), RoundedCornerShape(18.dp))
            .padding(horizontal = 12.dp, vertical = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        WhoScanReel(cast)
        LsText(
            label,
            style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center),
            color = colors.onMedia.copy(alpha = 0.78f),
            maxLines = 4,
        )
    }
}

@Composable
private fun WhoPendingBadge(label: String) {
    val colors = Ls.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(PendingBg.copy(alpha = 0.90f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SpinnerRing(16.dp, 2.dp, 800)
        LsText(
            label,
            style = Ls.type.cardMeta.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
            color = colors.onMedia.copy(alpha = 0.85f),
        )
    }
}
