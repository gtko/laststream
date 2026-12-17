package app.laststream.ui.screens.player

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.model.FaceBox
import kotlin.math.min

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

    /** Calcule l'origine (x, y) centrée d'une étiquette de taille réelle `[tagWidth, tagHeight]` dans le conteneur. */
    fun placeTag(
        rect: ScreenFaceRect,
        tagWidth: Float,
        tagHeight: Float,
        gapPx: Float,
        containerWidth: Float,
        containerHeight: Float,
        marginPx: Float = 8f,
    ): Pair<Float, Float> {
        val maxLeft = (containerWidth - tagWidth - marginPx).coerceAtLeast(marginPx)
        val left = (rect.left + rect.width / 2f - tagWidth / 2f).coerceIn(marginPx, maxLeft)
        val maxTop = (containerHeight - tagHeight - marginPx).coerceAtLeast(marginPx)
        val rawTop = if (rect.tagAbove) rect.top - tagHeight - gapPx else rect.top + rect.height + gapPx
        val top = rawTop.coerceIn(marginPx, maxTop)
        return left to top
    }
}

private val ScanLineHot = Color(0xD9FF8C6E)

internal fun DrawScope.drawFaceFrame(
    borderColor: Color,
    accent: Color,
    shade: Color,
    radiusPx: Float,
    strokePx: Float,
    selected: Boolean,
    known: Boolean,
    dashed: Boolean,
) {
    val corner = CornerRadius(radiusPx, radiusPx)
    if (selected) {
        // Halo lumineux accent lisse (parité `.lp-who-face.is-sel` `box-shadow: 0 0 28px rgba(accent, 0.45)`).
        val glowSteps = 12
        val maxSpread = 22.dp.toPx()
        val ringStroke = 3.5.dp.toPx()
        for (step in glowSteps downTo 1) {
            val t = step.toFloat() / glowSteps
            val spread = t * maxSpread
            val a = (1f - t) * (1f - t) * 0.14f + 0.015f
            drawRoundRect(
                color = accent.copy(alpha = a),
                topLeft = Offset(-spread, -spread),
                size = Size(size.width + spread * 2f, size.height + spread * 2f),
                cornerRadius = CornerRadius(radiusPx + spread * 0.45f, radiusPx + spread * 0.45f),
                style = Stroke(width = ringStroke),
            )
        }
    }
    if (selected || known) {
        drawRoundRect(
            color = shade.copy(alpha = 0.42f),
            topLeft = Offset(-1.5.dp.toPx(), -1.5.dp.toPx()),
            size = Size(size.width + 3.dp.toPx(), size.height + 3.dp.toPx()),
            cornerRadius = CornerRadius(radiusPx + 1.5.dp.toPx(), radiusPx + 1.5.dp.toPx()),
            style = Stroke(width = 1.5.dp.toPx()),
        )
    }
    val stroke = if (dashed) {
        Stroke(width = strokePx, pathEffect = PathEffect.dashPathEffect(floatArrayOf(10.dp.toPx(), 7.dp.toPx()), 0f))
    } else {
        Stroke(width = strokePx)
    }
    drawRoundRect(color = borderColor, cornerRadius = corner, style = stroke)
}

/** Visée Tauri (`.lp-who-aim` + `.lp-who-aim-line`) : coins qui respirent et ligne qui balaie le visage. */
@Composable
internal fun WhoFaceAimOverlay(accent: Color) {
    val inf = rememberInfiniteTransition(label = "whoAim")
    val breathe by inf.animateFloat(
        initialValue = 1f,
        targetValue = 1.04f,
        animationSpec = infiniteRepeatable(tween(1200, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "aimBreathe",
    )
    val sweep by inf.animateFloat(
        initialValue = -0.22f,
        targetValue = 1.05f,
        animationSpec = infiniteRepeatable(tween(1300, easing = LinearEasing), RepeatMode.Restart),
        label = "aimSweep",
    )
    Canvas(
        Modifier
            .fillMaxSize()
            .graphicsLayer { scaleX = breathe; scaleY = breathe }
            .clip(RoundedCornerShape(14.dp)),
    ) {
        val barH = size.height * 0.22f
        val barTop = sweep * size.height
        drawRect(
            brush = Brush.verticalGradient(
                colorStops = arrayOf(
                    0f to Color.Transparent,
                    0.85f to accent.copy(alpha = 0.22f),
                    1f to ScanLineHot,
                ),
                startY = barTop,
                endY = barTop + barH,
            ),
            topLeft = Offset(0f, barTop),
            size = Size(size.width, barH),
        )
        val arm = min(18.dp.toPx(), min(size.width, size.height) * 0.35f)
        val thick = 3.dp.toPx()
        drawRect(accent, Offset(0f, 0f), Size(arm, thick))
        drawRect(accent, Offset(0f, 0f), Size(thick, arm))
        drawRect(accent, Offset(size.width - arm, 0f), Size(arm, thick))
        drawRect(accent, Offset(size.width - thick, 0f), Size(thick, arm))
        drawRect(accent, Offset(0f, size.height - thick), Size(arm, thick))
        drawRect(accent, Offset(0f, size.height - arm), Size(thick, arm))
        drawRect(accent, Offset(size.width - arm, size.height - thick), Size(arm, thick))
        drawRect(accent, Offset(size.width - thick, size.height - arm), Size(thick, arm))
    }
}
