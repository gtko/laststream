package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties

/** Source d'interactions + drapeau de focus + état visuel, pour les contrôles du design system. */
class LsInteraction internal constructor(val source: MutableInteractionSource, val focus: FocusFlag, val state: LsInteractionState)

@Composable
fun rememberLsInteraction(): LsInteraction {
    val source = remember { MutableInteractionSource() }
    val focus = remember { FocusFlag() }
    val state = rememberInteractionState(focus, source)
    return remember(source, focus, state) { LsInteraction(source, focus, state) }
}

/** Focus, survol et clic d'un contrôle (sans ondulation Material : l'état se voit au fond, au zoom et à l'anneau). */
fun Modifier.lsClickable(
    interaction: LsInteraction,
    onClick: () -> Unit,
    enabled: Boolean = true,
    role: Role? = Role.Button,
    label: String? = null,
    focusRequester: FocusRequester? = null,
    focusable: Boolean = true,
): Modifier = this
    .navLeaf(enabled && focusable)
    .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
    .focusProperties { canFocus = focusable }
    .onFocusChanged { interaction.focus.value = it.isFocused }
    .hoverable(interaction.source, enabled)
    .clickable(interaction.source, indication = null, enabled = enabled, onClickLabel = label, role = role, onClick = onClick)

enum class LsButtonKind { Primary, Ghost, Outline }

/** Tailles du web : `.btn` (48), `.btn-sm` (38), `.btn-pill` (56, Lecture de la fiche), mobile de la une (40). */
enum class LsButtonSize { Regular, Small, Pill, Compact }

/**
 * Bouton (`.btn`, `.btn-primary`, `.btn-ghost`) : survol plus clair et levé d'1 dp, désactivé à 45 %. En TV le focus
 * l'agrandit (×1,05) avec un anneau accent de 4 dp ; au clavier, anneau accent de 2 dp écarté de 3 dp.
 */
@Composable
fun LsButton(
    text: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: LsButtonKind = LsButtonKind.Primary,
    icon: ImageVector? = null,
    size: LsButtonSize = LsButtonSize.Regular,
    enabled: Boolean = true,
    focusRequester: FocusRequester? = null,
    contentDescription: String? = null,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val perf = LocalLsPerf.current
    val i = rememberLsInteraction()
    val hover = i.state.hoverVisible && enabled
    val bgTarget = when (kind) {
        LsButtonKind.Primary -> if (hover || (i.state.ringVisible && !metrics.isTv)) colors.accentHover else colors.accent
        LsButtonKind.Ghost -> colors.ink.copy(alpha = if (hover) 0.22f else 0.14f)
        LsButtonKind.Outline -> if (hover) colors.accent.copy(alpha = 0.18f) else Color.Transparent
    }
    val fg = when (kind) {
        LsButtonKind.Primary -> colors.onAccent
        else -> colors.text
    }
    val bg by animateColorAsState(bgTarget, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = perf.reducedMotion), label = "btnBg")
    val lift by animateDpAsState(if (hover) (-1).dp else 0.dp, LsMotion.tween(LsDurations.BUTTON_LIFT, LsEasing.Standard, reduced = perf.reducedMotion), label = "btnLift")
    val scale by animateFloatAsState(
        if (i.state.ringVisible) metrics.buttonGrow else 1f,
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = perf.reducedMotion), label = "btnScale",
    )
    val ring = ringAlpha(i.state.ringVisible)
    val radius = if (size == LsButtonSize.Pill) 28.dp else 10.dp
    val (minH, pad, style, iconSize) = when (size) {
        LsButtonSize.Regular -> Quad(48.dp, PaddingValues(horizontal = 26.dp, vertical = 14.dp), type.button, 18.dp)
        LsButtonSize.Small -> Quad(38.dp, PaddingValues(horizontal = 16.dp, vertical = 8.dp), type.button.copy(fontSize = 14.sp), 16.dp)
        LsButtonSize.Pill -> Quad(56.dp, PaddingValues(horizontal = 34.dp), type.buttonPill, 22.dp)
        LsButtonSize.Compact -> Quad(40.dp, PaddingValues(horizontal = 12.dp, vertical = 9.dp), type.button, 16.dp)
    }
    val ringStyle = LsRings.control()
    Row(
        modifier
            .graphicsLayer {
                translationY = lift.toPx()
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.45f
            }
            .ring(ringStyle, radius) { ring.value }
            .clip(RoundedCornerShape(radius))
            .background(bg)
            .buttonBorder(kind, hover, radius, colors)
            .lsClickable(i, onClick, enabled, label = contentDescription ?: text, focusRequester = focusRequester)
            .defaultMinSize(minHeight = minH)
            .padding(pad),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) LsIcon(icon, tint = fg, size = iconSize, contentDescription = if (text == null) contentDescription else null)
        // Téléphone : un libellé trop long passe à la ligne au lieu de sortir du bouton (`white-space: normal`).
        if (text != null) LsText(text, style = style, color = fg, maxLines = if (metrics.isMobile) 2 else 1, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

private fun Modifier.buttonBorder(kind: LsButtonKind, hover: Boolean, radius: Dp, colors: LsColors): Modifier = when (kind) {
    LsButtonKind.Outline -> border(1.5.dp, colors.accent, RoundedCornerShape(radius))
    LsButtonKind.Ghost -> border(1.dp, colors.ink.copy(alpha = if (hover) 0.24f else 0.14f), RoundedCornerShape(radius))
    LsButtonKind.Primary -> this
}

private data class Quad(val minH: Dp, val pad: PaddingValues, val style: androidx.compose.ui.text.TextStyle, val icon: Dp)

/**
 * Bouton rond sur image (`.f-round`, `.btn-round`, flèches de rangée et de la une) : fond translucide, contour clair,
 * survol plus sombre et ×1,06.
 */
@Composable
fun LsRoundButton(
    icon: ImageVector,
    onClick: () -> Unit,
    contentDescription: String,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    selected: Boolean = false,
    focusable: Boolean = true,
    focusRequester: FocusRequester? = null,
) {
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val metrics = LocalLsMetrics.current
    val i = rememberLsInteraction()
    val hover = i.state.hoverVisible
    var tooltipDismissed by remember { mutableStateOf(false) }
    val bgTarget = when {
        selected -> colors.accent.copy(alpha = 0.25f)
        hover -> colors.roundHover
        else -> colors.surface.copy(alpha = 0.55f)
    }
    val bg by animateColorAsState(bgTarget, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = perf.reducedMotion), label = "roundBg")
    val scale by animateFloatAsState(
        if (hover) 1.06f else if (i.state.ringVisible) metrics.pillGrow else 1f,
        LsMotion.tween(LsDurations.BUTTON_LIFT, LsEasing.Standard, reduced = perf.reducedMotion), label = "roundScale",
    )
    val ring = ringAlpha(i.state.ringVisible)
    Box(
        modifier
            .size(size)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(LsRings.control(), size / 2) { ring.value }
            .clip(CircleShape)
            .background(bg)
            .border(1.dp, if (selected) colors.accent else colors.ink.copy(alpha = 0.16f), CircleShape)
            .dismissTooltipOnClick { tooltipDismissed = it }
            .lsClickable(i, onClick, label = contentDescription, focusRequester = focusRequester, focusable = focusable),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(icon, tint = colors.text, size = 22.dp, contentDescription = contentDescription)
        LsHoverTooltip(hover && !tooltipDismissed, contentDescription)
    }
}

private fun Modifier.dismissTooltipOnClick(onDismiss: (Boolean) -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            when (awaitPointerEvent(PointerEventPass.Initial).type) {
                PointerEventType.Press -> onDismiss(true)
                PointerEventType.Exit -> onDismiss(false)
            }
        }
    }
}

/** Place l'infobulle centrée au-dessus du bouton (ou dessous près du bord haut), sans recouvrir la cible. */
internal class RoundButtonTooltipPositionProvider(private val gapPx: Int) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize,
    ): IntOffset {
        val desiredX = anchorBounds.left + (anchorBounds.width - popupContentSize.width) / 2
        val maxX = (windowSize.width - popupContentSize.width - gapPx).coerceAtLeast(0)
        val x = desiredX.coerceIn(minOf(gapPx, maxX), maxX)
        val aboveY = anchorBounds.top - popupContentSize.height - gapPx
        val maxY = (windowSize.height - popupContentSize.height - gapPx).coerceAtLeast(0)
        val y = if (aboveY >= gapPx) aboveY else (anchorBounds.bottom + gapPx).coerceAtMost(maxY)
        return IntOffset(x, y)
    }
}

/** Infobulle discrète au survol souris sur bureau uniquement (aucune allocation ni nœud hors survol). */
@Composable
internal fun LsHoverTooltip(hover: Boolean, text: String) {
    if (!hover || text.isBlank()) return
    val metrics = LocalLsMetrics.current
    if (metrics.isTv || metrics.isMobile) return
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(8.dp)
    val gapPx = with(LocalDensity.current) { 8.dp.roundToPx() }
    val provider = remember(gapPx) { RoundButtonTooltipPositionProvider(gapPx) }
    val textStyle = LocalLsTextStyle.current.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold)
    Popup(
        popupPositionProvider = provider,
        properties = PopupProperties(focusable = false),
    ) {
        Box(
            Modifier
                .clip(shape)
                .background(colors.surface.copy(alpha = 0.96f))
                .border(1.dp, colors.line2, shape)
                .padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            LsText(text, style = textStyle, color = colors.text, maxLines = 1)
        }
    }
}

/** Bouton icône de la barre du haut (`.icon-btn`) : 44 dp, fond `ink` 8 %. */
@Composable
fun LsIconButton(icon: ImageVector, onClick: () -> Unit, contentDescription: String, modifier: Modifier = Modifier, tint: Color = Color.Unspecified) {
    val colors = LocalLsColors.current
    val i = rememberLsInteraction()
    val ring = ringAlpha(i.state.ringVisible)
    val bg by animateColorAsState(colors.ink.copy(alpha = if (i.state.hoverVisible) 0.14f else 0.08f), label = "iconBg")
    Box(
        modifier
            .size(44.dp)
            .ring(LsRings.control(), 22.dp) { ring.value }
            .clip(CircleShape)
            .background(bg)
            .lsClickable(i, onClick, label = contentDescription),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(icon, tint = if (tint.isSpecified) tint else colors.text, size = 20.dp, contentDescription = contentDescription)
    }
}
