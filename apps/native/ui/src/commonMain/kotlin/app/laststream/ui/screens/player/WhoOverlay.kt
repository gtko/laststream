package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
import app.laststream.core.model.DetectedFace
import app.laststream.core.model.FaceBox
import app.laststream.core.model.WhoAiAnswer
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx
import kotlin.math.min
import kotlin.math.roundToInt

/** Rectangle d'un visage projeté en pixels sur la surface d'affichage (`contain`), avec placement de son étiquette. */
internal data class ScreenFaceRect(
    val left: Float,
    val top: Float,
    val width: Float,
    val height: Float,
    val tagAbove: Boolean,
)

/** Projection géométrique `contain` des cadres normalisés [FaceBox] vers la surface de lecture (parité `match.ts:boxOnScreen`). */
internal object WhoOverlayGeometry {
    private const val ABOVE_THRESHOLD = 0.72f

    fun mapFaceToScreen(
        box: FaceBox,
        videoWidth: Int,
        videoHeight: Int,
        containerWidth: Float,
        containerHeight: Float,
    ): ScreenFaceRect {
        if (containerWidth <= 0f || containerHeight <= 0f) {
            return ScreenFaceRect(0f, 0f, 0f, 0f, tagAbove = false)
        }
        val fitLeft: Float
        val fitTop: Float
        val fitW: Float
        val fitH: Float
        if (videoWidth > 0 && videoHeight > 0) {
            val scale = min(containerWidth / videoWidth.toFloat(), containerHeight / videoHeight.toFloat())
            fitW = videoWidth * scale
            fitH = videoHeight * scale
            fitLeft = (containerWidth - fitW) / 2f
            fitTop = (containerHeight - fitH) / 2f
        } else {
            fitLeft = 0f
            fitTop = 0f
            fitW = containerWidth
            fitH = containerHeight
        }
        val left = (fitLeft + box.x.coerceIn(0f, 1f) * fitW).coerceIn(0f, containerWidth)
        val top = (fitTop + box.y.coerceIn(0f, 1f) * fitH).coerceIn(0f, containerHeight)
        val width = (box.w.coerceIn(0f, 1f) * fitW).coerceAtMost(containerWidth - left).coerceAtLeast(0f)
        val height = (box.h.coerceIn(0f, 1f) * fitH).coerceAtMost(containerHeight - top).coerceAtLeast(0f)
        val tagAbove = (top + height) > containerHeight * ABOVE_THRESHOLD
        return ScreenFaceRect(left = left, top = top, width = width, height = height, tagAbove = tagAbove)
    }
}

/**
 * Calque interactif « Qui est à l'écran ? » posé sur l'image en pause (parité `whoView.ts`) :
 * - repères discrets cliquables sur chaque visage détecté (bordure continue douce, jamais de masque en pointillés) ;
 * - étiquette nom/personnage si identifié par l'IA, sinon repère `#n` cliquable qui sélectionne le visage et ouvre le panneau ;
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
) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    val showFaces = paused && !who.animated && who.faces.isNotEmpty() && (!panelOpen || whoPanelOpen)
    val showPending = paused && who.scanning && !whoPanelOpen && !panelOpen

    BoxWithConstraints(modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val containerW = with(density) { maxWidth.toPx() }
        val containerH = with(density) { maxHeight.toPx() }
        val videoW = who.frame?.width?.takeIf { it > 0 } ?: ps.value.videoWidth
        val videoH = who.frame?.height?.takeIf { it > 0 } ?: ps.value.videoHeight

        AnimatedVisibility(showFaces, enter = fadeIn(tween(240)), exit = fadeOut(tween(160))) {
            Box(Modifier.fillMaxSize()) {
                who.faces.forEachIndexed { index, face ->
                    val rect = WhoOverlayGeometry.mapFaceToScreen(face.box, videoW, videoH, containerW, containerH)
                    if (rect.width >= 16f && rect.height >= 16f) {
                        WhoFaceMarker(
                            index = index,
                            face = face,
                            rect = rect,
                            selected = index == who.selectedFace,
                            identified = who.identifiedByFace[index],
                            containerWidthPx = containerW,
                            onClick = { onSelectFace(index) },
                        )
                    }
                }
            }
        }

        AnimatedVisibility(
            showPending,
            modifier = Modifier.align(Alignment.TopStart).padding(start = 24.dp, top = 84.dp),
            enter = fadeIn(tween(200)),
            exit = fadeOut(tween(150)),
        ) {
            WhoPendingBadge()
        }
    }
}

@Composable
private fun WhoFaceMarker(
    index: Int,
    face: DetectedFace,
    rect: ScreenFaceRect,
    selected: Boolean,
    identified: WhoAiAnswer?,
    containerWidthPx: Float,
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val density = LocalDensity.current
    val shape = RoundedCornerShape(14.dp)
    val borderColor = if (selected) colors.accent else colors.onMedia.copy(alpha = 0.65f)
    val borderWidth = if (selected) 2.5.dp else 1.5.dp
    val actorName = identified?.actor?.name?.takeIf { it.isNotBlank() }
    val desc = actorName ?: tx("Visage ${index + 1}, voir le détail", "Face ${index + 1}, view details")

    // Cadre discret cliquable autour du visage (bordure pleine, sans pointillés).
    Box(
        Modifier
            .offset { IntOffset(rect.left.roundToInt(), rect.top.roundToInt()) }
            .size(with(density) { rect.width.toDp() }, with(density) { rect.height.toDp() })
            .clip(shape)
            .border(borderWidth, borderColor, shape)
            .semantics { contentDescription = desc }
            .clickable(role = Role.Button, onClick = onClick),
    )

    WhoFaceTag(
        title = actorName ?: buildFaceTag(index, face.upsideDown),
        subtitle = faceTagSubtitle(identified, selected),
        accentSubtitle = selected && actorName == null,
        selected = selected,
        rect = rect,
        containerWidthPx = containerWidthPx,
        onClick = onClick,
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
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val density = LocalDensity.current
    val tagGapPx = with(density) { 8.dp.toPx() }
    val estTagW = with(density) { 156.dp.toPx() }
    val estTagH = with(density) { 46.dp.toPx() }
    val tagLeft = (rect.left + rect.width / 2f - estTagW / 2f).coerceIn(8f, (containerWidthPx - estTagW - 8f).coerceAtLeast(8f))
    val tagTop = if (rect.tagAbove) (rect.top - estTagH - tagGapPx).coerceAtLeast(8f) else rect.top + rect.height + tagGapPx

    Column(
        Modifier
            .offset { IntOffset(tagLeft.roundToInt(), tagTop.roundToInt()) }
            .widthIn(min = 120.dp, max = 210.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(colors.shade.copy(alpha = 0.92f))
            .border(1.dp, if (selected) colors.accent else colors.onMedia.copy(alpha = 0.16f), RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        LsText(
            text = title,
            style = Ls.type.cardTitle.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center),
            color = colors.onMedia,
            maxLines = 1,
        )
        LsText(
            text = subtitle,
            style = Ls.type.cardMeta.copy(fontSize = 11.sp, textAlign = TextAlign.Center),
            color = if (accentSubtitle) colors.accent else colors.onMedia.copy(alpha = 0.78f),
            maxLines = 1,
        )
    }
}

private fun buildFaceTag(index: Int, upsideDown: Boolean): String {
    val base = tx("Visage #${index + 1}", "Face #${index + 1}")
    return if (upsideDown) "$base · 180°" else base
}

@Composable
private fun WhoPendingBadge() {
    val colors = Ls.colors
    Row(
        Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(colors.shade.copy(alpha = 0.88f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.14f), RoundedCornerShape(999.dp))
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        SpinnerRing(16.dp, 2.dp, 900)
        LsText(PlayerTexts.current.whoScanning, style = Ls.type.cardMeta.copy(fontWeight = FontWeight.SemiBold), color = colors.onMedia)
    }
}
