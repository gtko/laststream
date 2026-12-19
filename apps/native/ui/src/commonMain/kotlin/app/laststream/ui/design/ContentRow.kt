package app.laststream.ui.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** Position d'une carte dans sa rangée : le zoom part du bord intérieur pour la première et la dernière. */
enum class RowEdge { First, Middle, Last, Only }

/** Ce que la rangée sait d'une de ses cartes (fourni à [FocusableCard] par [LocalRowItem]). */
@Stable
class RowItem internal constructor(val index: Int, val edge: RowEdge, private val row: RowFocus) {
    internal fun reportActive(active: Boolean) = row.report(index, active)
}

val LocalRowItem = compositionLocalOf<RowItem?> { null }

/** Carte choisie (focus) et carte active (focus visible ou survol) d'une rangée. */
@Stable
internal class RowFocus {
    var focused by mutableIntStateOf(-1)
    var active by mutableIntStateOf(-1)
    fun report(index: Int, isActive: Boolean) {
        if (isActive) active = index else if (active == index) active = -1
    }
}

/**
 * Décalage d'une voisine de la carte choisie (fonction pure, testée), en fraction de sa propre largeur (hors TV) ou en
 * nombre de `cardShift` (TV, ±4 voisines visibles). Même règle que styles.css (`kf-push`) : la carte du bord grossit d'un
 * seul côté, toute la place gagnée pousse l'autre côté.
 */
internal fun pushFor(index: Int, focused: Int, count: Int, tv: Boolean, grow: Float): Float {
    if (focused < 0 || index == focused) return 0f
    if (tv) {
        val d = index - focused
        return if (d in -4..-1) -1f else if (d in 1..4) 1f else 0f
    }
    val g = grow - 1f
    val first = focused == 0
    val last = focused == count - 1
    return when {
        index > focused -> if (first) g else if (last) 0f else g / 2f
        else -> if (last) -g else if (first) 0f else -g / 2f
    }
}

/**
 * Bout de rangée (`fastRowStep` de remote/spatial.ts) : → sur la dernière carte ne sort pas de la rangée (rien à côté),
 * au lieu de sauter vers ce qui se trouve plus haut ou plus bas à droite (points du bandeau, rail d'amis). ← reste libre :
 * il mène au rail de navigation.
 */
private fun Modifier.stopsAtRowEnd(): Modifier =
    focusProperties { onExit = { if (requestedFocusDirection == FocusDirection.Right) cancelFocusChange() } }.focusGroup()

/** Pas de défilement automatique « au plus court » dans la rangée : c'est elle qui ancre la carte choisie à gauche. */
@OptIn(ExperimentalFoundationApi::class)
private val NoAutoScroll = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float = 0f
}

/**
 * Rangée de cartes (`.row-section` + `.row`) :
 * - glisse comme remote/glide.ts : la carte choisie à la télécommande reste ancrée à gauche (sur la marge de page),
 *   avec la marge de fin `gutter` ; translate de 220 ms en TV, ressort amorti ailleurs ;
 * - écarte les voisines de la carte agrandie (`kf-push`, TV : ±4 voisines de 14 dp) ;
 * - réserve la place de l'anneau et du zoom (`--ring-room`) : rien n'est rogné, l'espacement visible reste celui du web ;
 * - apparition en cascade des 8 premières cartes (`m-slide` : 24 dp, 420 ms, +35 ms par carte) ;
 * - au bureau, flèches ‹ › au survol de la souris.
 *
 * La rangée occupe toute la largeur (elle déborde dans la marge de page), le contenu reste aligné sur [startPadding].
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun <T> ContentRow(
    items: List<T>,
    modifier: Modifier = Modifier,
    title: String? = null,
    key: ((T) -> Any)? = null,
    state: LazyListState = rememberLazyListState(),
    startPadding: Dp = LocalLsMetrics.current.gutter,
    itemSpacing: Dp = LocalLsMetrics.current.rowItemGap,
    grow: Float = LocalLsMetrics.current.cardGrow,
    appear: Boolean = true,
    titleTrailing: (@Composable () -> Unit)? = null,
    titleLeading: (@Composable () -> Unit)? = null,
    itemContent: @Composable (index: Int, item: T) -> Unit,
) {
    RecompositionProbe(PerfZones.ROW)
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val input = LocalInputMode.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val row = remember { RowFocus() }
    val tv = metrics.isTv
    val count = items.size

    // Entrée en cascade : seulement pendant la première seconde de la rangée (pas en revenant par défilement).
    var entering by remember { mutableStateOf(appear && !perf.reducedMotion) }
    LaunchedEffect(Unit) {
        delay(1000)
        entering = false
    }

    // Place de l'anneau et du zoom autour des cartes ; l'espacement extérieur reste celui du web (4 px au-dessus, 12 dessous).
    val padTop = if (tv) 20.dp else metrics.ringRoom
    val padBottom = if (tv) 28.dp else metrics.ringRoom
    val visibleTop = 4.dp
    val visibleBottom = 12.dp

    Column(modifier.fillMaxWidth()) {
        if (title != null) {
            Row(
                Modifier.padding(start = startPadding, end = metrics.gutter, bottom = metrics.rowTitleGap),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                titleLeading?.invoke()
                LsText(title, style = type.rowTitle, maxLines = 1)
                titleTrailing?.invoke()
            }
        }
        val hoverSource = remember { MutableInteractionSource() }
        val rowHovered by hoverSource.collectHovered()
        Box(
            Modifier
                .fillMaxWidth()
                .hoverable(hoverSource)
                .layout { measurable, constraints ->
                    // La rangée déborde de sa réserve d'anneau, comme la marge négative du web.
                    val top = (padTop - visibleTop).roundToPx()
                    val bottom = (padBottom - visibleBottom).roundToPx()
                    val p = measurable.measure(constraints)
                    layout(p.width, (p.height - top - bottom).coerceAtLeast(0)) { p.place(0, -top) }
                },
        ) {
            CompositionLocalProvider(LocalBringIntoViewSpec provides NoAutoScroll) {
                LazyRow(
                    state = state,
                    modifier = Modifier.fillMaxWidth().stopsAtRowEnd(),
                    contentPadding = PaddingValues(start = startPadding, end = metrics.gutter, top = padTop, bottom = padBottom),
                    horizontalArrangement = Arrangement.spacedBy(itemSpacing),
                ) {
                    itemsIndexed(items, key = key?.let { k -> { _: Int, it: T -> k(it) } }) { index, item ->
                        RecompositionProbe(PerfZones.ROW_ITEM)
                        val edge = when {
                            count == 1 -> RowEdge.Only
                            index == 0 -> RowEdge.First
                            index == count - 1 -> RowEdge.Last
                            else -> RowEdge.Middle
                        }
                        val info = remember(index, edge, row) { RowItem(index, edge, row) }
                        val pushAnim = rememberPush(row, index, count, grow)
                        val shiftPx = with(androidx.compose.ui.platform.LocalDensity.current) { metrics.cardShift.toPx() }
                        val enter = remember { if (entering && index < LsDurations.ROW_ITEMS_ANIMATED) Animatable(0f) else null }
                        if (enter != null) {
                            LaunchedEffect(enter) {
                                delay((LsDurations.ROW_ITEM_FIRST_DELAY + LsDurations.ROW_ITEM_STEP * index).toLong())
                                enter.animateTo(1f, LsMotion.tween(LsDurations.SLOW, LsEasing.Out))
                            }
                        }
                        val slidePx = with(androidx.compose.ui.platform.LocalDensity.current) { 24.dp.toPx() }
                        Box(
                            Modifier
                                .liftWhen { row.active == index || row.focused == index }
                                .graphicsLayer {
                                    val e = enter?.value ?: 1f
                                    val push = pushAnim.value
                                    translationX = (if (tv) push * shiftPx else push * size.width) + (1f - e) * slidePx
                                    alpha = e
                                }
                                .onFocusChanged { f ->
                                    if (f.hasFocus) {
                                        row.focused = index
                                        if (input.isRemote) scope.launch { glideTo(state, index, tv, perf.reducedMotion) }
                                    } else if (row.focused == index) {
                                        row.focused = -1
                                    }
                                },
                        ) {
                            CompositionLocalProvider(LocalRowItem provides info) { itemContent(index, item) }
                        }
                    }
                }
            }
            if (metrics.device == LsDevice.Desktop && input.isPointer) {
                RowArrows(state, rowHovered, startPadding, scope, perf.reducedMotion, Modifier.matchParentSize().padding(top = visibleTop, bottom = visibleBottom))
            }
        }
    }
}

/**
 * Décalage animé d'une carte de rangée ([pushFor]) : la cible est suivie hors composition (snapshotFlow), si bien qu'un
 * pas de focus ne recompose pas les voisines poussées ; seule la couche graphique relit la valeur animée.
 */
@Composable
private fun rememberPush(row: RowFocus, index: Int, count: Int, grow: Float): Animatable<Float, AnimationVector1D> {
    val input = LocalInputMode.current
    val tv = LocalLsMetrics.current.isTv
    val reduced = LocalLsPerf.current.reducedMotion
    val target = { if (input.isRemote) pushFor(index, row.focused, count, tv, grow) else 0f }
    val anim = remember { Animatable(Snapshot.withoutReadObservation(target)) }
    LaunchedEffect(index, count, tv, grow, reduced) {
        snapshotFlow(target).collectLatest { anim.animateTo(it, LsMotion.cardZoom(tv, reduced)) }
    }
    return anim
}

/**
 * Passe la carte au-dessus de ses voisines quand [lifted] est vrai (équivalent de `Modifier.zIndex`), lu au placement :
 * changer de carte choisie replace les cartes sans les recomposer.
 */
internal fun Modifier.liftWhen(lifted: () -> Boolean): Modifier = layout { measurable, constraints ->
    val p = measurable.measure(constraints)
    layout(p.width, p.height) { p.place(0, 0, zIndex = if (lifted()) LIFTED_Z else 0f) }
}

private const val LIFTED_Z = 3f

/** Ancre la carte [index] au début de la rangée (sur la marge de page), borné à la fin du contenu. */
internal suspend fun glideTo(state: LazyListState, index: Int, tv: Boolean, reduced: Boolean) {
    val info = state.layoutInfo.visibleItemsInfo.firstOrNull { it.index == index }
    if (info == null) {
        state.animateScrollToItem(index)
        return
    }
    val delta = info.offset.toFloat()
    if (delta != 0f) state.animateScrollBy(delta, LsMotion.rowGlide(tv, reduced))
}

/** Flèches ‹ › au survol de la rangée (souris au bureau) : défilent d'une largeur de rangée. */
@Composable
private fun RowArrows(
    state: LazyListState,
    hovered: Boolean,
    startPadding: Dp,
    scope: kotlinx.coroutines.CoroutineScope,
    reduced: Boolean,
    modifier: Modifier,
) {
    val alpha by animateFloatAsState(if (hovered) 1f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "arrows")
    Box(modifier.graphicsLayer { this.alpha = alpha }) {
        val step: (Int) -> Unit = { dir ->
            scope.launch {
                val w = state.layoutInfo.viewportSize.width - state.layoutInfo.beforeContentPadding - state.layoutInfo.afterContentPadding
                state.animateScrollBy(dir * w.toFloat(), LsMotion.glide(reduced))
            }
        }
        if (state.canScrollBackward) {
            LsRoundButton(LsIcons.Back, onClick = { step(-1) }, contentDescription = "Précédent", size = 44.dp,
                modifier = Modifier.align(Alignment.CenterStart).padding(start = (startPadding - 28.dp).coerceAtLeast(4.dp)), focusable = false)
        }
        if (state.canScrollForward) {
            LsRoundButton(LsIcons.Chev, onClick = { step(1) }, contentDescription = "Suivant", size = 44.dp,
                modifier = Modifier.align(Alignment.CenterEnd).padding(end = 6.dp), focusable = false)
        }
    }
}
