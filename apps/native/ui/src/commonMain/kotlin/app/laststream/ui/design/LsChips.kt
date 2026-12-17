package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Pastille de filtre (`.pill`, saisons, filtres de Ma liste) : contour, choisie = pleine claire (`aria-pressed`).
 * TV : agrandie ×1,08 au focus, anneau accent posé à l'intérieur (la bande de pastilles défile).
 */
@Composable
fun LsChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    count: String? = null,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val perf = LocalLsPerf.current
    val i = rememberLsInteraction()
    val hover = i.state.hoverVisible
    val spec = LsMotion.tween<Color>(LsDurations.HOVER, LsEasing.Standard, reduced = perf.reducedMotion)
    val bg by animateColorAsState(if (selected) colors.text else Color.Transparent, spec, label = "pillBg")
    val fg by animateColorAsState(if (selected) colors.bg else if (hover) colors.textHi else colors.muted, spec, label = "pillFg")
    val border by animateColorAsState(if (selected) colors.text else if (hover) colors.muted else colors.line3, spec, label = "pillBorder")
    val scale by animateFloatAsState(
        if (i.state.ringVisible) metrics.pillGrow else 1f,
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = perf.reducedMotion), label = "pillScale",
    )
    val ring = ringAlpha(i.state.ringVisible)
    val shape = RoundedCornerShape(50)
    val ringStyle = LsRings.control().let { if (metrics.isTv) it.copy(offset = (-4).dp) else it }
    Row(
        modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(ringStyle, 21.dp) { ring.value }
            .clip(shape)
            .background(bg)
            .border(1.5.dp, border, shape)
            .lsClickable(i, onClick, role = Role.Tab, label = text)
            .defaultMinSize(minHeight = if (metrics.isMobile) 34.dp else 42.dp)
            .padding(horizontal = if (metrics.isMobile) 13.dp else 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (icon != null) LsIcon(icon, tint = fg, size = 18.dp)
        LsText(text, style = type.pill, color = fg, maxLines = 1)
        if (count != null) {
            Box(Modifier.clip(RoundedCornerShape(50)).background(colors.ink.copy(alpha = 0.14f)).padding(horizontal = 6.dp, vertical = 1.dp)) {
                LsText(count, style = type.chip.copy(fontSize = type.contLeft.fontSize), color = fg)
            }
        }
    }
}

/** Puce d'information non cliquable (`.chip` : durée, note, VF…). */
@Composable
fun LsTag(text: String, modifier: Modifier = Modifier, icon: ImageVector? = null, color: Color = Color.Unspecified) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val mobile = LocalLsMetrics.current.isMobile
    val shape = RoundedCornerShape(6.dp)
    Row(
        modifier
            .clip(shape)
            .background(colors.ink.copy(alpha = 0.14f))
            .border(1.dp, colors.ink.copy(alpha = 0.12f), shape)
            .padding(horizontal = if (mobile) 7.dp else 9.dp, vertical = if (mobile) 2.dp else 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val c = if (color.isSpecified) color else colors.text
        if (icon != null) LsIcon(icon, tint = c, size = 14.dp)
        LsText(text, style = type.chip, color = c, maxLines = 1)
    }
}

/** Sur-titre de la une (`.eyebrow` : « TENDANCE N°1 · FILM »), majuscules espacées sur fond translucide. */
@Composable
fun LsEyebrow(text: String, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val mobile = LocalLsMetrics.current.isMobile
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier
            .clip(shape)
            .background(colors.ink.copy(alpha = 0.12f))
            .border(1.dp, colors.ink.copy(alpha = 0.14f), shape)
            .padding(horizontal = if (mobile) 9.dp else 12.dp, vertical = if (mobile) 4.dp else 6.dp),
    ) {
        LsText(text, style = LocalLsType.current.eyebrow, color = colors.text, maxLines = 1, uppercase = true)
    }
}

/** Pastille « +N » ou « Nouveau » à l'accent (`.t-new`, `.cont-new`). */
@Composable
fun LsBadge(text: String, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    Box(modifier.clip(RoundedCornerShape(50)).background(colors.accent).padding(horizontal = 10.dp, vertical = 4.dp)) {
        LsText(text, style = LocalLsType.current.contLeft.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.ExtraBold), color = colors.onAccent, maxLines = 1)
    }
}

/**
 * Onglets d'espace (`.hub-tabs` : TV, Streaming, Ma liste…) : Sora, onglet courant souligné de 3 dp à l'accent.
 * TV : 22 sp, agrandi ×1,08 au focus (courbe 0.2, 0.8, 0.2, 1 en 160 ms).
 */
@Composable
fun LsTabs(tabs: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val metrics = LocalLsMetrics.current
    LazyRow(
        // La bande déborde de sa réserve d'anneau (`--ring-room`) : le premier onglet reste aligné sur la marge.
        modifier.bleed(metrics.ringRoom),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isTv) 8.dp else 4.dp),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = metrics.ringRoom, vertical = metrics.ringRoom),
    ) {
        itemsIndexed(tabs) { index, label -> LsTab(label, index == selected) { onSelect(index) } }
    }
}

@Composable
private fun LsTab(label: String, current: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val fg by animateColorAsState(
        if (current || i.state.hoverVisible || i.state.ringVisible) colors.text else colors.muted,
        LsMotion.tween(LsDurations.FAST, LsEasing.Snappy, reduced = perf.reducedMotion), label = "tabFg",
    )
    val bar by animateFloatAsState(if (current) 1f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = perf.reducedMotion), label = "tabBar")
    val scale by animateFloatAsState(
        if (i.state.ringVisible && metrics.isTv) 1.08f else 1f,
        LsMotion.tween(LsDurations.FAST, LsEasing.Snappy, reduced = perf.reducedMotion), label = "tabScale",
    )
    val ring = ringAlpha(i.state.ringVisible)
    val accent = colors.accent
    Box(
        Modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(LsRings.control().copy(offset = 2.dp), 10.dp) { ring.value }
            .drawBehind {
                val h = 3.dp.toPx()
                if (bar > 0f) drawRect(accent.copy(alpha = bar), Offset(0f, size.height - h), Size(size.width, h))
            }
            .lsClickable(i, onClick, role = Role.Tab, label = label)
            .padding(horizontal = 14.dp, vertical = if (metrics.isTv) 8.dp else 10.dp),
    ) {
        LsText(label, style = type.tab, color = fg, maxLines = 1)
    }
}

/**
 * Barre de progression (`.progress` : 4 dp, piste `ink` 20 %, remplissage accent). [fraction] de 0 à 1.
 */
@Composable
fun LsProgressBar(fraction: Float, modifier: Modifier = Modifier, height: Dp = 4.dp, rounded: Boolean = false, track: Color = Color.Unspecified) {
    val colors = LocalLsColors.current
    val f = fraction.coerceIn(0f, 1f)
    val shape = RoundedCornerShape(if (rounded) height / 2 else 0.dp)
    Box(modifier.fillMaxWidth().height(height).clip(shape).background(if (track.isSpecified) track else colors.ink.copy(alpha = 0.2f))) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(f).clip(shape).background(colors.accent))
    }
}

/** Agrandit la zone d'un élément de [room] de chaque côté sans changer sa place (réserve d'anneau dans ce qui défile). */
fun Modifier.bleed(room: Dp): Modifier = layout { measurable, constraints ->
    val r = room.roundToPx()
    val wide = constraints.copy(
        maxWidth = if (constraints.hasBoundedWidth) constraints.maxWidth + 2 * r else constraints.maxWidth,
        maxHeight = if (constraints.hasBoundedHeight) constraints.maxHeight + 2 * r else constraints.maxHeight,
    )
    val p = measurable.measure(wide)
    layout((p.width - 2 * r).coerceAtLeast(0), (p.height - 2 * r).coerceAtLeast(0)) { p.place(-r, -r) }
}
