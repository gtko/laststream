package app.laststream.ui.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Anneau de focus du web : trait plein écarté de l'élément (`outline` + `outline-offset`), qui suit l'arrondi. Un écart
 * négatif le pose à l'intérieur (cartes hors TV : la rangée rognait l'extérieur). Jamais rogné : il est dessiné hors du
 * découpage de l'élément, et les rangées réservent `ringRoom` autour.
 */
@Immutable
data class RingStyle(val color: Color, val width: Dp, val offset: Dp)

/** Styles d'anneau selon l'appareil (styles.css et motion.css). */
object LsRings {
    /** Boutons, pastilles, onglets : 2 dp accent à 3 dp ; TV 4 dp accent à 4 dp. */
    @Composable
    fun control(): RingStyle {
        val m = LocalLsMetrics.current
        return RingStyle(LocalLsColors.current.accent, m.ringWidth, m.ringOffset)
    }

    /** Affiches : 2 dp accent à l'intérieur ; TV 4 dp blanc (`--text-hi`) collé au bord. */
    @Composable
    fun card(): RingStyle {
        val m = LocalLsMetrics.current
        val c = LocalLsColors.current
        return if (m.isTv) RingStyle(c.textHi, 4.dp, 0.dp) else RingStyle(c.accent, 2.dp, (-2).dp)
    }

    /** Liseré du survol souris d'une carte : 2 dp `--dim` à l'intérieur, sans orange. */
    @Composable
    fun hover(): RingStyle = RingStyle(LocalLsColors.current.dim, 2.dp, (-2).dp)
}

/**
 * Dessine un anneau autour du contenu ; [alpha] est lu au dessin seulement (aucune recomposition pendant le fondu).
 * À placer AVANT un `clip` dans la chaîne : l'anneau reste hors du découpage.
 */
fun Modifier.ring(style: RingStyle, radius: Dp, alpha: () -> Float): Modifier = drawWithContent {
    drawContent()
    val a = alpha()
    if (a <= 0.001f) return@drawWithContent
    val w = style.width.toPx()
    val inset = style.offset.toPx() + w / 2f
    val r = (radius.toPx() + style.offset.toPx() + w / 2f).coerceAtLeast(0f)
    val rr = r.coerceAtMost(minOf(size.width, size.height) / 2f + inset)
    drawRoundRect(
        color = style.color,
        topLeft = Offset(-inset, -inset),
        size = Size(size.width + 2 * inset, size.height + 2 * inset),
        cornerRadius = CornerRadius(rr),
        alpha = a,
        style = Stroke(w),
    )
}

/** État visuel d'un élément interactif : focus et survol, et ce qu'ils montrent selon le mode d'entrée. */
class LsInteractionState internal constructor(
    private val focusedState: State<Boolean>,
    private val hoveredState: State<Boolean>,
    private val input: InputModeState,
) {
    val focused: Boolean get() = focusedState.value
    val hovered: Boolean get() = hoveredState.value

    /** Anneau visible : focus à la télécommande ou au clavier (`:focus-visible`). */
    val ringVisible: Boolean get() = focused && input.isRemote

    /** Survol souris (liseré, fonds plus clairs). */
    val hoverVisible: Boolean get() = hovered && input.isPointer

    /** Élément « actif » : zoom, textes révélés. Survol souris = focus, comme sur le web. */
    val active: Boolean get() = ringVisible || hoverVisible
}

/** Suit le survol d'une source d'interactions. */
@Composable
fun InteractionSource.collectHovered(): State<Boolean> {
    val hovered = remember { mutableStateOf(false) }
    LaunchedEffect(this) {
        var count = 0
        interactions.collect {
            when (it) {
                is HoverInteraction.Enter -> count++
                is HoverInteraction.Exit -> count = (count - 1).coerceAtLeast(0)
            }
            hovered.value = count > 0
        }
    }
    return hovered
}

/** Holder mutable du focus (mis à jour par `onFocusChanged`). */
class FocusFlag {
    var value by mutableStateOf(false)
}

@Composable
internal fun rememberInteractionState(focus: FocusFlag, source: InteractionSource): LsInteractionState {
    val hovered = source.collectHovered()
    val input = LocalInputMode.current
    val focusState = remember(focus) { derivedFocus(focus) }
    return remember(focus, hovered, input) { LsInteractionState(focusState, hovered, input) }
}

private fun derivedFocus(f: FocusFlag): State<Boolean> = object : State<Boolean> {
    override val value: Boolean get() = f.value
}

/** Opacité animée d'un anneau (fondu `--m-fast`). */
@Composable
internal fun ringAlpha(visible: Boolean): State<Float> {
    val reduced = LocalLsPerf.current.reducedMotion
    return animateFloatAsState(if (visible) 1f else 0f, LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = reduced), label = "ring")
}
