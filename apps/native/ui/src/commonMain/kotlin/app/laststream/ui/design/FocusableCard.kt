package app.laststream.ui.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.zIndex

/** Ce que voit le contenu d'une [FocusableCard] : état actif et modificateur de la zone image (anneau + arrondi). */
class CardScope internal constructor(
    val interaction: LsInteractionState,
    private val ringStyle: RingStyle,
    private val hoverStyle: RingStyle,
    private val ringAlpha: () -> Float,
    private val hoverAlpha: () -> Float,
    private val art: CardArt = CardArt(0L),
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

    /**
     * Image de la vignette (`.card-media > img`) : elle grandit jusqu'au fond de la fiche que la carte ouvre (voir
     * ArtMorph.kt) ; [image] devient le fond provisoire de la fiche pendant son chargement.
     */
    @Composable
    fun Modifier.cardArt(image: String?, radius: Dp = LocalLsMetrics.current.cardRadius): Modifier {
        art.image = image
        return artMorphSource(art.id, radius)
    }
}

/** Identifiant partagé de l'image d'une carte et image affichée, lus au clic pour armer la transition. */
internal class CardArt(val id: Long) {
    var image: String? = null

    fun arm() {
        if (id != 0L) ArtMorph.arm(id, image)
    }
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
    val ringStyle = LsRings.card()
    val hoverStyle = LsRings.hover()
    val artId = rememberArtId()
    val art = remember(artId) { CardArt(artId) }
    val scope = remember(state, ring, hover, ringStyle, hoverStyle, art) {
        CardScope(state, ringStyle, hoverStyle, { ring.value }, { hover.value }, art)
    }
    Box(
        modifier
            .zIndex(if (active) 3f else 0f)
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
            .rememberFocus()
            .hoverable(source)
            .combinedClickable(
                interactionSource = source,
                indication = null,
                onClickLabel = contentDescription,
                onLongClick = onLongClick,
                onClick = {
                    art.arm()
                    onClick()
                },
            ),
    ) { scope.content() }
}
