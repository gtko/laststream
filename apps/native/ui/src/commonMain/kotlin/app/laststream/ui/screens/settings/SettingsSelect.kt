package app.laststream.ui.screens.settings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onSizeChanged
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
import app.laststream.ui.design.Dpad
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.dpad
import app.laststream.ui.design.isBack
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.onRemoteKeys
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.trackInputMode
import kotlinx.coroutines.delay

/** Écart entre le contrôle et la liste ouverte (`.sel-pop { top: calc(100% + 6px) }`). */
private val PopGap = 6.dp

/** Largeur minimale de la liste ouverte (`width: max(100%, 300px)` ; téléphone : 260 px). */
private val PopMinWidth = 300.dp
private val PopMinWidthPhone = 260.dp

/** Hauteur maximale de la liste ouverte : `min(420px, 65vh)`. */
private val PopMaxHeight = 420.dp
private const val POP_MAX_SCREEN = 0.65f

/**
 * Place la liste sous le contrôle, alignée sur son bord gauche ; sans la place dessous, au-dessus ; jamais hors de la
 * fenêtre. Pur, testé.
 */
internal fun selectPopupOffset(anchor: IntRect, window: IntSize, popup: IntSize, gap: Int): IntOffset {
    val below = anchor.bottom + gap
    val above = anchor.top - gap - popup.height
    val y = when {
        below + popup.height <= window.height -> below
        above >= 0 -> above
        else -> (window.height - popup.height).coerceAtLeast(0)
    }
    val x = anchor.left.coerceAtMost(window.width - popup.width).coerceAtLeast(0)
    return IntOffset(x, y)
}

/** Option voisine pour ↑ / ↓ dans la liste ouverte (bornée aux extrémités). Pur, testé. */
internal fun selectStep(current: Int, size: Int, dir: Dpad): Int = when (dir) {
    Dpad.Up -> (current - 1).coerceAtLeast(0)
    Dpad.Down -> (current + 1).coerceAtMost(size - 1)
    else -> current
}

private class AnchoredBelow(private val gap: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset =
        selectPopupOffset(anchorBounds, windowSize, popupContentSize, gap)
}

/** Valeur voisine à ← / → sur la liste fermée (`.set-step`), ou null au bord / pour ↑ ↓. Pur, testé. */
internal fun selectNeighbour(current: Int, size: Int, dir: Dpad): Int? = when (dir) {
    Dpad.Left -> (current - 1).takeIf { current > 0 }
    Dpad.Right -> (current + 1).takeIf { current in 0 until size - 1 }
    else -> null
}

/**
 * Liste déroulante (`select.set-input` / `.sel` du web) : la valeur et un chevron ; le choix s'ouvre dans une liste
 * ancrée sous le contrôle (`.sel-pop` : fond `surface`, filet `line-2`, arrondi 12, ombre portée). Télécommande :
 * gauche / droite passent à la valeur voisine sans ouvrir (`.set-step` du web), OK ouvre, ↑ / ↓ parcourent, Retour ferme.
 */
@Composable
internal fun <T> SettingSelect(title: String, options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var anchorWidth by remember { mutableStateOf(0) }
    val label = options.firstOrNull { it.first == selected }?.second ?: options.firstOrNull()?.second.orEmpty()
    val idx = options.indexOfFirst { it.first == selected }
    Box {
        SelectField(title, label, open, onOpen = { open = true }, onStep = { d -> selectNeighbour(idx, options.size, d)?.let { onSelect(options[it].first) } }) { anchorWidth = it }
        if (open) {
            val minW = with(LocalDensity.current) { anchorWidth.toDp() }
            SelectPopup(options, idx, minW, onDismiss = { open = false }) { v -> onSelect(v); open = false }
        }
    }
}

/** Contrôle fermé (`select.set-input`) : bordure accentuée ouverte, ◀ ▶ et fond clair au focus en TV, chevron sinon. */
@Composable
private fun SelectField(title: String, label: String, open: Boolean, onOpen: () -> Unit, onStep: (Dpad) -> Unit, onWidth: (Int) -> Unit) {
    val tv = Ls.metrics.isTv
    val i = rememberLsInteraction()
    val focusLit = tv && i.state.ringVisible
    val turn by animateFloatAsState(if (open) 180f else 0f, LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = Ls.perf.reducedMotion), label = "selChev")
    val fill = selectFill(tv, focusLit)
    val border = selectBorder(open, i.state.hoverVisible)
    Row(
        Modifier
            // Largeur intrinsèque (`width: auto; min-width: 220px`), bornée par la ligne : la valeur s'abrège au besoin.
            .width(IntrinsicSize.Max)
            .widthIn(min = 220.dp)
            .onSizeChanged { onWidth(it.width) }
            .ring(LsRings.control(), 10.dp) { if (i.state.ringVisible && !tv) 1f else 0f }
            .selectFrame(tv, fill, border, onStep)
            .lsClickable(i, onOpen, label = title)
            .height(44.dp)
            .padding(start = 14.dp, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) { SelectValue(label, tv, focusLit, turn) }
}

/** Cadre du contrôle : fond, filet hors TV, ← / → en TV. */
private fun Modifier.selectFrame(tv: Boolean, fill: Color, border: Color, onStep: (Dpad) -> Unit): Modifier {
    val shape = RoundedCornerShape(10.dp)
    val framed = clip(shape).background(fill)
    return if (tv) framed.onRemoteKeys(onDpad = { d: Dpad -> stepConsumed(d, onStep) }) else framed.border(1.dp, border, shape)
}

/** Valeur du contrôle, entre ◀ ▶ en TV, suivie du chevron (qui pivote liste ouverte) ailleurs. */
@Composable
private fun RowScope.SelectValue(label: String, tv: Boolean, focusLit: Boolean, turn: Float) {
    val colors = Ls.colors
    val arrow = if (focusLit) colors.accent else colors.dim
    if (tv) LsText("◀", style = Ls.type.cardMeta, color = arrow)
    LsText(label, Modifier.weight(1f, fill = false), style = Ls.type.body15.copy(fontSize = optionSize(tv)), color = if (focusLit) colors.bg else colors.text, maxLines = 1)
    if (tv) LsText("▶", style = Ls.type.cardMeta, color = arrow)
    else LsIcon(LsPlayerIcons.ChevDown, Modifier.graphicsLayer { rotationZ = turn }, tint = colors.dim, size = 18.dp)
}

/** ← / → changent de valeur (consommées) ; ↑ / ↓ passent à la ligne voisine. */
private fun stepConsumed(d: Dpad, onStep: (Dpad) -> Unit): Boolean {
    if (d != Dpad.Left && d != Dpad.Right) return false
    onStep(d)
    return true
}

/** Taille du texte d'une valeur : 18 en TV, 15 ailleurs. */
private fun optionSize(tv: Boolean) = if (tv) 18.sp else 15.sp

/** Fond du contrôle : clair au focus TV, `surface` en TV, `bg` ailleurs. */
@Composable
private fun selectFill(tv: Boolean, focusLit: Boolean): Color = when {
    focusLit -> Ls.colors.text
    tv -> Ls.colors.surface
    else -> Ls.colors.bg
}

/** Bordure : accentuée liste ouverte, `line-3` au survol, `line-2` sinon. */
@Composable
private fun selectBorder(open: Boolean, hover: Boolean): Color = when {
    open -> lerpColor(Ls.colors.line2, Ls.colors.accent, 0.55f)
    hover -> Ls.colors.line3
    else -> Ls.colors.line2
}

/** Mélange de deux couleurs (`color-mix(in srgb, …)`). */
private fun lerpColor(a: Color, b: Color, t: Float): Color =
    Color(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t, a.alpha + (b.alpha - a.alpha) * t)

/** Touches de la liste ouverte : Retour la ferme (au relâché), ↑ / ↓ déplacent le focus d'une option. */
private fun selectPopupKey(e: KeyEvent, at: Int, size: Int, onDismiss: () -> Unit, focus: (Int) -> Unit): Boolean {
    if (e.isBack()) {
        if (e.type == KeyEventType.KeyUp) onDismiss()
        return true
    }
    val d = e.dpad()
    if (e.type != KeyEventType.KeyDown || d == null) return false
    val next = selectStep(at, size, d)
    if (next != at) focus(next)
    return true
}

/** Liste ouverte (`.sel-pop`) : focus sur l'option choisie, ↑ / ↓, OK, Retour / Échap ou clic dehors pour fermer. */
@Composable
private fun <T> SelectPopup(options: List<Pair<T, String>>, current: Int, anchorWidth: Dp, onDismiss: () -> Unit, onPick: (T) -> Unit) {
    val colors = Ls.colors
    val gap = with(LocalDensity.current) { PopGap.roundToPx() }
    val provider = remember(gap) { AnchoredBelow(gap) }
    val requesters = remember(options.size) { List(options.size) { FocusRequester() } }
    var at by remember { mutableStateOf(current.coerceAtLeast(0)) }
    val maxH = LocalLsScreen.current?.height?.let { minOf(PopMaxHeight, it * POP_MAX_SCREEN) } ?: PopMaxHeight
    val minW = maxOf(anchorWidth, if (Ls.metrics.isMobile) PopMinWidthPhone else PopMinWidth)
    val shape = RoundedCornerShape(12.dp)
    LaunchedEffect(Unit) { focusFirst(requesters, at) }
    Popup(popupPositionProvider = provider, onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) {
        Column(
            Modifier
                .trackInputMode(Ls.input)
                .onPreviewKeyEvent { e -> selectPopupKey(e, at, options.size, onDismiss) { runCatching { requesters[it].requestFocus() } } }
                // `width: max(100%, 300px)` : la largeur du contrôle, 300 dp au moins (260 sur téléphone).
                .width(minW)
                .then(if (Ls.perf.lite) Modifier else Modifier.shadow(18.dp, shape, ambientColor = colors.shade, spotColor = colors.shade))
                .clip(shape)
                .background(colors.surface)
                .border(1.dp, colors.line2, shape)
                .heightIn(max = maxH)
                .verticalScroll(rememberScrollState())
                .padding(vertical = 4.dp),
        ) {
            options.forEachIndexed { n, (v, l) ->
                OptionLine(l, n == current, requesters[n], onFocus = { at = n }) { onPick(v) }
            }
        }
    }
}

/** La liste est composée au passage suivant : quelques essais pour donner le focus à l'option choisie. */
private suspend fun focusFirst(requesters: List<FocusRequester>, at: Int) {
    repeat(10) {
        if (requesters.isEmpty() || runCatching { requesters[at].requestFocus() }.getOrDefault(false)) return
        delay(16)
    }
}

/** Option de la liste (`.sel-opt`) : coche de l'option choisie, survol et sélection sur un voile clair. */
@Composable
private fun OptionLine(label: String, selected: Boolean, focus: FocusRequester, onFocus: () -> Unit, onClick: () -> Unit) {
    val colors = Ls.colors
    val tv = Ls.metrics.isTv
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val focused = i.state.focused
    LaunchedEffect(focused) { if (focused) onFocus() }
    Row(
        Modifier
            .fillMaxWidth()
            .ring(LsRings.control().copy(offset = (-2).dp), 8.dp) { if (i.state.ringVisible) 1f else 0f }
            .background(if (lit) colors.ink.copy(alpha = 0.07f) else Color.Transparent)
            .lsClickable(i, onClick, role = Role.RadioButton, label = label, focusRequester = focus)
            .defaultMinSize(minHeight = if (tv) 52.dp else 40.dp)
            .padding(start = 10.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) { OptionText(label, selected, tv) }
}

/** Coche (choisie) et libellé d'une option. */
@Composable
private fun OptionText(label: String, selected: Boolean, tv: Boolean) {
    Box(Modifier.width(18.dp), contentAlignment = Alignment.Center) {
        if (selected) LsIcon(LsPlayerIcons.Check, tint = Ls.colors.accent, size = 15.dp)
    }
    LsText(
        label,
        Modifier.fillMaxWidth(),
        style = Ls.type.body15.copy(fontSize = optionSize(tv), fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal),
        color = if (selected) Ls.colors.textHi else Ls.colors.text,
        maxLines = 1,
    )
}
