package app.laststream.ui.screens.settings

import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.layout.layout
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Dpad
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.onRemoteKeys
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.shell.tryFocus

/** Carte de réglages (`.set-card`) : intitulé en petites capitales, description, lignes. */
@Composable
internal fun SettingsCard(title: String?, description: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val colors = Ls.colors
    Column(Modifier.fillMaxWidth()) {
        if (title != null) {
            LsText(title, style = Ls.type.eyebrow.copy(fontSize = if (Ls.metrics.isTv) 14.sp else 12.5.sp, letterSpacing = 0.08.em), color = colors.dim, uppercase = true, maxLines = 1)
            if (description != null) LsText(description, Modifier.padding(top = 6.dp), style = Ls.type.bodySmall.copy(fontSize = 13.5.sp, lineHeight = 1.45.em), color = colors.dim)
            Box(Modifier.height(4.dp))
        }
        content()
    }
}

/**
 * Ligne de réglage (`.set-row`) : libellé et description à gauche, contrôle à droite, filet entre deux lignes. TV : 64 dp,
 * fond `surface` quand la ligne a la sélection, description seulement alors.
 */
@Composable
internal fun SettingRow(label: String, description: String? = null, first: Boolean = false, stack: Boolean = false, control: @Composable () -> Unit) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val tv = metrics.isTv
    var focused by remember { mutableStateOf(false) }
    val line = colors.line
    val showDesc = description != null && (!tv || focused)
    val body = @Composable {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(label, style = Ls.type.body15.copy(fontSize = if (tv) 20.sp else 16.sp, fontWeight = FontWeight.Medium, lineHeight = 1.3.em), color = colors.text)
            if (showDesc) LsText(description!!, style = Ls.type.bodySmall.copy(fontSize = if (tv) 16.sp else 13.5.sp, fontWeight = FontWeight.Normal, lineHeight = 1.45.em), color = colors.dim)
        }
    }
    val m = Modifier
        .fillMaxWidth()
        // TV : le fond de sélection déborde de 18 dp de chaque côté, le texte reste aligné sur les titres de groupe.
        .then(if (tv) Modifier.layout { m, c ->
            val extra = 36.dp.roundToPx()
            val inner = if (c.hasBoundedWidth) c.copy(minWidth = c.maxWidth + extra, maxWidth = c.maxWidth + extra) else c
            val p = m.measure(inner)
            layout(if (c.hasBoundedWidth) c.maxWidth else p.width, p.height) { p.place(-extra / 2, 0) }
        } else Modifier)
        .searchTarget(label)
        .drawBehind { if (!first && !tv) drawLine(line, Offset(0f, 0f), Offset(size.width, 0f), 1.dp.toPx()) }
        .then(if (tv) Modifier.clip(RoundedCornerShape(14.dp)).background(if (focused) colors.surface else Color.Transparent) else Modifier)
        .onFocusChanged { focused = it.hasFocus }
        .defaultMinSize(minHeight = if (tv) 64.dp else 60.dp)
        .padding(horizontal = if (tv) 18.dp else 0.dp, vertical = if (tv) 8.dp else 10.dp)
    val minBodyWidth = if (metrics.isMobile) 160.dp else 220.dp
    val gap = if (metrics.isMobile) 16.dp else 24.dp
    SettingRowLayout(m, stack, minBodyWidth, gap, 10.dp, body, control)
}

/** Interrupteur (`.set-switch`) : 48×28, pastille blanche, accent quand actif. */
@Composable
internal fun SettingSwitch(checked: Boolean, label: String, onChange: (Boolean) -> Unit) {
    val colors = Ls.colors
    val reduced = Ls.perf.reducedMotion
    val i = rememberLsInteraction()
    val track by animateColorAsState(if (checked) colors.accent else colors.line3, LsMotion.tween(180, LsEasing.Standard, reduced = reduced), label = "swTrack")
    val x by animateFloatAsState(if (checked) 1f else 0f, LsMotion.tween(180, LsEasing.Standard, reduced = reduced), label = "swKnob")
    val knob = colors.textHi
    Box(
        Modifier
            .size(48.dp, 28.dp)
            .ring(LsRings.control(), 14.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(50))
            .background(track)
            .lsClickable(i, { onChange(!checked) }, role = Role.Switch, label = label)
            .drawBehind {
                val r = 11.dp.toPx()
                val pad = 3.dp.toPx()
                drawCircle(knob, r, Offset(pad + r + x * 20.dp.toPx(), size.height / 2))
            },
    )
}

/** Choix segmenté (`.set-seg`) : fond `surface`, option choisie sur `raise`. */
@Composable
internal fun <T> SettingSegmented(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    val colors = Ls.colors
    val tv = Ls.metrics.isTv
    Row(Modifier.clip(RoundedCornerShape(11.dp)).background(colors.surface).padding(3.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        for ((value, label) in options) {
            val i = rememberLsInteraction()
            val on = value == selected
            val focusLit = tv && i.state.ringVisible
            val bg by animateColorAsState(
                when { focusLit -> colors.text; on -> colors.raise; else -> Color.Transparent },
                LsMotion.tween(150, LsEasing.Standard, reduced = Ls.perf.reducedMotion), label = "seg",
            )
            val fg = when { focusLit -> colors.bg; on || i.state.hoverVisible -> colors.text; else -> colors.muted }
            Box(
                Modifier
                    .ring(LsRings.control().copy(offset = 1.dp), 8.dp) { if (i.state.ringVisible && !tv) 1f else 0f }
                    .clip(RoundedCornerShape(8.dp))
                    .background(bg)
                    .lsClickable(i, { onSelect(value) }, role = Role.RadioButton, label = label)
                    .defaultMinSize(minHeight = if (tv) 44.dp else 34.dp)
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                LsText(label, style = Ls.type.body15.copy(fontSize = if (tv) 17.sp else 13.5.sp, fontWeight = FontWeight.SemiBold), color = fg, maxLines = 1)
            }
        }
    }
}

/**
 * Liste déroulante (`select.set-input`) : la valeur et un chevron ; le choix s'ouvre dans une fenêtre. Télécommande :
 * gauche / droite passent à la valeur voisine sans ouvrir (`.set-step` du web).
 */
@Composable
internal fun <T> SettingSelect(title: String, options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    val colors = Ls.colors
    val tv = Ls.metrics.isTv
    val overlay = LocalSettingsOverlay.current
    var inlineOpen by remember { mutableStateOf(false) }
    val triggerFocus = remember { FocusRequester() }
    val i = rememberLsInteraction()
    val label = options.firstOrNull { it.first == selected }?.second ?: options.firstOrNull()?.second.orEmpty()
    val idx = options.indexOfFirst { it.first == selected }
    val focusLit = tv && i.state.ringVisible
    val dismiss = {
        if (overlay.attached) overlay.closeDialog() else inlineOpen = false
        triggerFocus.tryFocus()
        Unit
    }
    val openMenu = {
        if (overlay.attached) {
            overlay.showDialog {
                SelectOptionsDialog(title, options, selected, onPick = { onSelect(it); dismiss() }, onDismiss = dismiss)
            }
        } else {
            inlineOpen = true
        }
    }
    Row(
        Modifier
            .widthIn(min = 200.dp, max = if (tv) 320.dp else 280.dp)
            .ring(LsRings.control(), 10.dp) { if (i.state.ringVisible && !tv) 1f else 0f }
            .clip(RoundedCornerShape(10.dp))
            .background(if (focusLit) colors.text else if (tv) colors.surface else colors.bg)
            .then(if (tv) Modifier else Modifier.border(1.dp, if (i.state.hoverVisible) colors.line3 else colors.line2, RoundedCornerShape(10.dp)))
            .then(
                if (tv) Modifier.onRemoteKeys(onDpad = { d: Dpad ->
                    when (d) {
                        // Première valeur : Gauche rend la main au menu des rubriques.
                        Dpad.Left -> { if (idx > 0) onSelect(options[idx - 1].first); idx > 0 }
                        Dpad.Right -> { if (idx in 0 until options.size - 1) onSelect(options[idx + 1].first); true }
                        else -> false
                    }
                }) else Modifier,
            )
            .lsClickable(i, openMenu, label = title, focusRequester = triggerFocus)
            .height(44.dp)
            .padding(start = 14.dp, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (tv) LsText("◀", style = Ls.type.cardMeta, color = if (focusLit) colors.accent else colors.dim)
        LsText(label, Modifier.weight(1f), style = Ls.type.body15.copy(fontSize = if (tv) 18.sp else 15.sp), color = if (focusLit) colors.bg else colors.text, maxLines = 1)
        if (tv) LsText("▶", style = Ls.type.cardMeta, color = if (focusLit) colors.accent else colors.dim)
        else LsIcon(LsPlayerIcons.ChevDown, tint = colors.dim, size = 18.dp)
    }
    if (!overlay.attached && inlineOpen) {
        SelectOptionsDialog(title, options, selected, onPick = { onSelect(it); dismiss() }, onDismiss = dismiss)
    }
}

/** Fenêtre modale des options d'un [SettingSelect], affichée à la racine des Réglages (jamais dans la ligne). */
@Composable
private fun <T> SelectOptionsDialog(title: String, options: List<Pair<T, String>>, selected: T, onPick: (T) -> Unit, onDismiss: () -> Unit) {
    LsDialog(visible = true, onDismiss = onDismiss, title = title, maxWidth = 480.dp) {
        Column(Modifier.fillMaxWidth().heightIn(max = 420.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for ((v, l) in options) OptionLine(l, v == selected) { onPick(v) }
        }
    }
}

@Composable
private fun OptionLine(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    Row(
        Modifier
            .fillMaxWidth()
            .ring(LsRings.control().copy(offset = (-2).dp), 12.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(12.dp))
            .background(if (lit) colors.surface2 else Color.Transparent)
            .lsClickable(i, onClick, role = Role.RadioButton, label = label)
            .defaultMinSize(minHeight = 48.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(label, Modifier.weight(1f), style = Ls.type.body15.copy(fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium), color = if (selected) colors.text else colors.soft, maxLines = 2)
        if (selected) LsIcon(LsPlayerIcons.Check, tint = colors.accent, size = 20.dp)
    }
}

/** Pastille radio (coche dans un rond, `.set-chip-i`). */
@Composable
internal fun RadioDot(on: Boolean) {
    val colors = Ls.colors
    Box(
        Modifier.size(22.dp).clip(CircleShape).background(if (on) colors.accent else Color.Transparent)
            .border(1.5.dp, if (on) colors.accent else colors.ink.copy(alpha = 0.5f), CircleShape),
        contentAlignment = Alignment.Center,
    ) { if (on) LsIcon(LsPlayerIcons.Check, tint = colors.onAccent, size = 14.dp) }
}

/** Élément du menu des réglages (`.set-nav-i`) ; TV : sélection = pastille claire. */
@Composable
internal fun SettingsNavItem(label: String, summary: String?, current: Boolean, mobile: Boolean, onClick: () -> Unit, onFocus: (() -> Unit)? = null, focusRequester: FocusRequester? = null) {
    val colors = Ls.colors
    val tv = Ls.metrics.isTv
    val i = rememberLsInteraction()
    val focusLit = tv && i.state.ringVisible
    val bg by animateColorAsState(
        when { focusLit -> colors.text; current && !mobile -> colors.surface2; else -> Color.Transparent },
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = Ls.perf.reducedMotion), label = "navBg",
    )
    val fg = when { focusLit -> colors.bg; current || i.state.hoverVisible || mobile -> colors.text; else -> colors.dim }
    if (mobile) {
        Column(
            Modifier.fillMaxWidth()
                .ring(LsRings.control().copy(offset = 0.dp), 8.dp) { if (i.state.ringVisible) 1f else 0f }
                .lsClickable(i, onClick, label = label)
                .padding(vertical = 13.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            LsText(label, style = Ls.type.rowTitle.copy(fontSize = 19.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em), color = colors.text, maxLines = 1)
            if (summary != null) LsText(summary, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Normal), color = colors.dim, maxLines = 2)
        }
        return
    }
    Box(
        Modifier
            .fillMaxWidth()
            .ring(LsRings.control().copy(offset = (-2).dp), 12.dp) { if (i.state.ringVisible && !tv) 1f else 0f }
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .onFocusChanged { if (it.isFocused && tv) onFocus?.invoke() }
            .lsClickable(i, onClick, label = label, focusRequester = focusRequester)
            .defaultMinSize(minHeight = if (tv) 52.dp else 44.dp)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        LsText(label, style = Ls.type.body15.copy(fontSize = if (tv) 19.sp else 15.sp, fontWeight = FontWeight.SemiBold), color = fg, maxLines = 1)
    }
}

/** Petite vignette d'ambiance (`.theme-card` de Réglages › Apparence) : aperçu du fond, de l'accent et du texte. */
@Composable
internal fun ThemeCard(name: String, bg: Color, surface: Color, accent: Color, text: Color, tag: String?, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val i = rememberLsInteraction()
    val scale by animateFloatAsState(if (i.state.ringVisible && metrics.isTv) 1.04f else 1f, LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = Ls.perf.reducedMotion), label = "themeCard")
    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(LsRings.control(), 12.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .background(bg)
            .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else if (i.state.hoverVisible) colors.dim else colors.line2, shape)
            .lsClickable(i, onClick, role = Role.RadioButton, label = name),
    ) {
        Box(Modifier.fillMaxWidth().padding(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(40.dp, 30.dp).clip(RoundedCornerShape(4.dp)).background(surface))
                    Box(Modifier.size(40.dp, 40.dp).clip(RoundedCornerShape(4.dp)).background(accent))
                    Box(Modifier.size(40.dp, 30.dp).clip(RoundedCornerShape(4.dp)).background(surface))
                }
                Box(Modifier.width(100.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(text.copy(alpha = 0.75f)))
                Box(Modifier.width(66.dp).height(4.dp).clip(RoundedCornerShape(2.dp)).background(text.copy(alpha = 0.45f)))
            }
            if (tag != null) {
                LsText(tag, Modifier.align(Alignment.TopEnd), style = Ls.type.contLeft.copy(fontSize = 11.sp), color = text.copy(alpha = 0.8f), maxLines = 1)
            }
        }
        Row(
            Modifier.fillMaxWidth().background(surface.copy(alpha = 0.9f)).padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsText(name, Modifier.weight(1f), style = Ls.type.body15.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = text, maxLines = 1)
            RadioDot(selected)
        }
    }
}
