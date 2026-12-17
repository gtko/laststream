package app.laststream.ui.screens.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.unit.Dp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.screens.detail.tx

/** « Plus de réglages » (`.set-more` du web) : réglages fins repliés, dépliés en glissant (220 ms). */
@Composable
internal fun MoreSettings(count: Int = 0, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    // Un résultat de la recherche replié ici déplie la section.
    val expand = LocalSettingsHighlight.current.expandMore
    LaunchedEffect(expand) { if (expand) open = true }
    val reduced = Ls.perf.reducedMotion
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        MoreSettingsToggle(open = open, count = count) { open = !open }
        AnimatedVisibility(
            open,
            enter = expandVertically(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced)) + fadeIn(),
            exit = shrinkVertically(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced)) + fadeOut(),
        ) { Column(verticalArrangement = Arrangement.spacedBy(36.dp)) { content() } }
    }
}

@Composable
private fun MoreSettingsToggle(open: Boolean, count: Int, onToggle: () -> Unit) {
    val i = rememberLsInteraction()
    Row(
        Modifier.lsClickable(i, onToggle, label = tx("Plus de réglages", "More settings")).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val lit = i.state.hoverVisible || i.state.ringVisible
        val fg = if (lit) Ls.colors.accentHover else Ls.colors.accent
        val title = if (open) tx("Moins de réglages", "Fewer settings") else tx("Plus de réglages", "More settings")
        LsText(title, style = Ls.type.body15.copy(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold), color = fg)
        if (count > 0 && !open) MoreCountBadge(count)
        LsIcon(LsPlayerIcons.ChevDown, Modifier.rotate(if (open) 180f else 0f), tint = fg, size = 18.dp)
    }
}

@Composable
private fun MoreCountBadge(count: Int) {
    Box(
        Modifier.defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
            .clip(CircleShape)
            .background(Ls.colors.accent.copy(alpha = 0.16f))
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText("$count", style = Ls.type.bodySmall.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = Ls.colors.accent)
    }
}

/** Valeur affichée à droite d'une ligne (`.set-val`). */
@Composable
internal fun SettingValue(text: String) {
    LsText(text, style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = Ls.colors.soft, maxLines = 1)
}

/** Petit bouton d'action d'une ligne (`.btn.btn-ghost.btn-sm`). */
@Composable
internal fun SettingAction(text: String, onClick: () -> Unit, kind: LsButtonKind = LsButtonKind.Ghost, enabled: Boolean = true) {
    LsButton(text, onClick, kind = kind, size = LsButtonSize.Small, enabled = enabled)
}

/** Puces à cocher (`.set-chips`) : genres exclus, catégories. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SettingChips(options: List<Pair<String, String>>, selected: (String) -> Boolean, onToggle: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((id, label) in options) LsChip(label, selected(id), { onToggle(id) })
    }
}

/** Paragraphe d'information d'une carte (`.hm-info`, `.set-hint`). */
@Composable
internal fun SettingHint(text: String) {
    LsText(text, style = Ls.type.bodySmall.copy(fontSize = 14.sp, lineHeight = 21.sp), color = Ls.colors.dim)
}

/**
 * Mise en page réactive d'une ligne de réglage : côte à côte tant que le libellé garde au moins [minBodyWidth], sinon
 * empilée sur deux lignes pour éviter les colonnes de texte écrasées.
 */
@Composable
internal fun SettingRowLayout(
    modifier: Modifier,
    stack: Boolean,
    minBodyWidth: Dp,
    gap: Dp,
    stackGap: Dp,
    body: @Composable () -> Unit,
    control: @Composable () -> Unit,
) {
    Layout(
        content = { Box { body() }; Box { control() } },
        modifier = modifier,
    ) { measurables, constraints ->
        val maxW = constraints.maxWidth
        val ctl = measurables[1].measure(constraints.copy(minWidth = 0, minHeight = 0))
        val hasCtl = ctl.width > 0 || ctl.height > 0
        val remaining = if (hasCtl) maxW - ctl.width - gap.roundToPx() else maxW
        val stacked = stack || !constraints.hasBoundedWidth || (hasCtl && remaining < minBodyWidth.roundToPx())
        val bodyW = if (stacked) maxW else remaining
        val txt = measurables[0].measure(constraints.copy(minWidth = bodyW, maxWidth = bodyW, minHeight = 0))
        placeSettingRow(txt, ctl, hasCtl, stacked, maxW, constraints.minHeight, stackGap.roundToPx())
    }
}

private fun MeasureScope.placeSettingRow(
    txt: Placeable,
    ctl: Placeable,
    hasCtl: Boolean,
    stacked: Boolean,
    maxW: Int,
    minH: Int,
    stackGapPx: Int,
): MeasureResult {
    if (stacked) {
        val h = (txt.height + if (hasCtl) stackGapPx + ctl.height else 0).coerceAtLeast(minH)
        return layout(maxW, h) {
            txt.placeRelative(0, 0)
            if (hasCtl) ctl.placeRelative(0, txt.height + stackGapPx)
        }
    }
    val h = maxOf(txt.height, ctl.height, minH)
    return layout(maxW, h) {
        txt.placeRelative(0, (h - txt.height) / 2)
        if (hasCtl) ctl.placeRelative(maxW - ctl.width, (h - ctl.height) / 2)
    }
}
