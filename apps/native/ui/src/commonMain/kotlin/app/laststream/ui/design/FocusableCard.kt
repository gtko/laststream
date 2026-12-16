package app.laststream.ui.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.zIndex

/**
 * Origine visuelle (rectangle en coordonnées racine) de la dernière carte activée, utilisée par le zoom d'ouverture et
 * de fermeture de fiche. État non observable : zéro recomposition supplémentaire lors de la navigation.
 */
@Stable
class CardOriginTracker {
    var lastActivatedBounds: Rect? = null
        private set

    fun record(bounds: Rect) {
        if (!bounds.isEmpty) lastActivatedBounds = bounds
    }

    fun consume(): Rect? = lastActivatedBounds.also { lastActivatedBounds = null }
}

val LocalCardOriginTracker = staticCompositionLocalOf<CardOriginTracker?> { null }

private class CardBounds {
    var rect: Rect = Rect.Zero
}

/** Ce que voit le contenu d'une [FocusableCard] : état actif et modificateur de la zone image (anneau + arrondi). */
class CardScope internal constructor(
    val interaction: LsInteractionState,
    private val ringStyle: RingStyle,
    private val hoverStyle: RingStyle,
    private val ringAlpha: () -> Float,
    private val hoverAlpha: () -> Float,
) {
    /** Carte active (focus télécommande/clavier ou survol souris) : textes révélés, ▶ central… */
    val active: Boolean get() = interaction.active

    /**
     * Zone image de la carte (`.card-media`) : arrondi, liseré du survol et anneau de focus, dessinés hors du découpage.
     */
    fun Modifier.cardMedia(radius: Dp): Modifier = this
        .ring(ringStyle, radius, ringAlpha)
        .ring(hoverStyle, radius, hoverAlpha)
        .clip(RoundedCornerShape(radius))
}

/**
 * Carte focalisable du web (`.card`) : agrandie au focus télécommande/clavier et au survol souris (×1,05, TV ×1,08,
 * courbe standard 280 ms, TV 200 ms), anneau sur la zone image, passe devant ses voisines. Dans une [ContentRow], le
 * zoom part du bord intérieur pour la première et la dernière carte, et la rangée écarte les voisines.
 *
 * OK / Entrée / clic : [onClick] ; OK maintenu, appui long, clic droit n'est pas géré ici : [onLongClick] (menu « … »).
 */
@Composable
fun FocusableCard(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    grow: Float = LocalLsMetrics.current.cardGrow,
    onLongClick: (() -> Unit)? = null,
    onFocused: (() -> Unit)? = null,
    focusRequester: FocusRequester? = null,
    contentDescription: String? = null,
    content: @Composable CardScope.() -> Unit,
) {
    RecompositionProbe(PerfZones.CARD)
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val source = remember { MutableInteractionSource() }
    val focus = remember { FocusFlag() }
    val state = rememberInteractionState(focus, source)
    val item = LocalRowItem.current
    val active = state.active
    LaunchedEffect(active, item) { item?.reportActive(active) }

    val scale by animateFloatAsState(
        if (active) grow else 1f,
        LsMotion.cardZoom(metrics.isTv, perf.reducedMotion),
        label = "cardZoom",
    )
    val ring = ringAlpha(state.ringVisible)
    val hover = ringAlpha(state.hoverVisible && !state.ringVisible)
    val origin = when (item?.edge) {
        RowEdge.First, RowEdge.Only -> TransformOrigin(0f, 0.5f)
        RowEdge.Last -> TransformOrigin(1f, 0.5f)
        else -> TransformOrigin.Center
    }
    val originTracker = LocalCardOriginTracker.current
    val bounds = remember { CardBounds() }
    val ringStyle = LsRings.card()
    val hoverStyle = LsRings.hover()
    val scope = remember(state, ring, hover, ringStyle, hoverStyle) {
        CardScope(state, ringStyle, hoverStyle, { ring.value }, { hover.value })
    }
    Box(
        modifier
            .zIndex(if (active) 3f else 0f)
            .onGloballyPositioned { bounds.rect = it.boundsInRoot() }
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                transformOrigin = origin
            }
            .then(if (focusRequester != null) Modifier.focusRequester(focusRequester) else Modifier)
            .onFocusChanged {
                focus.value = it.isFocused
                if (it.isFocused) onFocused?.invoke()
            }
            .hoverable(source)
            .combinedClickable(
                interactionSource = source,
                indication = null,
                onClickLabel = contentDescription,
                onLongClick = onLongClick,
                onClick = {
                    originTracker?.record(bounds.rect)
                    onClick()
                },
            ),
    ) { scope.content() }
}
