package app.laststream.ui.screens.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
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
internal fun MoreSettings(content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    // Un résultat de la recherche replié ici déplie la section.
    val expand = LocalSettingsHighlight.current.expandMore
    LaunchedEffect(expand) { if (expand) open = true }
    val reduced = Ls.perf.reducedMotion
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        val i = rememberLsInteraction()
        Row(
            Modifier.lsClickable(i, { open = !open }, label = tx("Plus de réglages", "More settings")).padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val lit = i.state.hoverVisible || i.state.ringVisible
            LsText(if (open) tx("Moins de réglages", "Fewer settings") else tx("Plus de réglages", "More settings"), style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = if (lit) Ls.colors.text else Ls.colors.soft)
            LsIcon(LsPlayerIcons.ChevDown, Modifier.rotate(if (open) 180f else 0f), tint = Ls.colors.dim, size = 18.dp)
        }
        AnimatedVisibility(
            open,
            enter = expandVertically(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced)) + fadeIn(),
            exit = shrinkVertically(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reduced)) + fadeOut(),
        ) { Column(verticalArrangement = Arrangement.spacedBy(36.dp)) { content() } }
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
