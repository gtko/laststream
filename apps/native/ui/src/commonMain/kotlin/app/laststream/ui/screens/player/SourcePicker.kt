package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.StreamSource
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/** Libellés des groupes (`QUALITY_LABEL` du web). */
internal fun groupTitle(g: SourceGroup): String = when (g) {
    SourceGroup.Uhd -> "4K · 2160p"
    SourceGroup.Qhd -> "2K · 1440p"
    SourceGroup.Fhd -> "Full HD · 1080p"
    SourceGroup.Hd -> "HD · 720p"
    SourceGroup.Sd -> "SD"
    SourceGroup.Other -> tx("Autres", "Other")
}

/** État du sélecteur : filtres et tri (`PickerSession` du web). */
internal class PickerState {
    var filters by mutableStateOf(SourceFilters())
    var sort by mutableStateOf(SourceSort.Recommended)
}

/**
 * Panneau Sources du lecteur (`openSourcePicker` monté dans `.lp-panel`, sources/picker.ts + player.css) : rappel du titre,
 * barre de filtres (résolution, langue, origine, affichage, tri), carte « Recommandé » avec sa raison, puis les sources
 * groupées par résolution. Navigable au D-pad (pastilles et cartes focalisables).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SourcePicker(heading: String, ranked: List<StreamSource>, current: StreamSource?, budget: SourceBudget, onPick: (StreamSource) -> Unit) {
    val state = remember { PickerState() }
    val colors = Ls.colors
    val f = state.filters
    val shown = SourceFacts.applyFilters(ranked, f)
    val rec = ranked.firstOrNull()?.takeIf { r -> shown.any { it.id == r.id } }
    val ordered = SourceFacts.sort(shown, state.sort, budget.minutes).filter { it.id != rec?.id }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 18.dp, bottom = 18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText("$heading · " + pickerCount(ranked.size, shown.size), style = Ls.type.body15.copy(fontSize = 15.sp), color = colors.muted)
        if (ranked.isEmpty()) {
            LsText(Strings.current.noSourceForTitle, style = Ls.type.body15, color = colors.dim)
            return@Column
        }
        PickerBar(ranked, state)
        if (budget.maxHeight > 0 && ranked.any { SourceChoice.heightOf(it) > budget.maxHeight }) CapNote(budget.maxHeight)
        if (rec != null) SourceCard(rec, budget, isRec = true, isCurrent = rec.id == current?.id) { onPick(rec) }
        SourceFacts.groups(ordered).forEach { (g, list) ->
            GroupHead(g, list.size)
            list.forEach { s -> SourceCard(s, budget, isRec = false, isCurrent = s.id == current?.id) { onPick(s) } }
        }
        if (shown.isEmpty()) LsText(tx("Aucune source ne correspond à ces filtres.", "No source matches these filters."), style = Ls.type.body15, color = colors.muted)
    }
}

/** « 12 sources (3 affichées) ». */
internal fun pickerCount(total: Int, shown: Int): String {
    val count = "$total source" + if (total > 1) "s" else ""
    return count + if (shown != total) tx(" ($shown affichées)", " ($shown shown)") else ""
}

/** Titre d'un groupe de résolution et sa pastille de compte. */
@Composable
private fun GroupHead(g: SourceGroup, n: Int) {
    val colors = Ls.colors
    Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(groupTitle(g), style = Ls.type.rowTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = colors.soft)
        LsText(
            "$n",
            Modifier.clip(RoundedCornerShape(50)).border(1.dp, colors.line2, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 1.dp),
            style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.dim,
        )
    }
}

/** Bandeau du plafond de résolution (`.s-cap`). */
@Composable
private fun CapNote(height: Int) {
    val colors = Ls.colors
    val label = if (height >= 2160) "4K" else if (height == 1440) "2K" else "${height}p"
    LsText(
        tx("Plafond de résolution : $label · les sources au-dessus restent disponibles. À régler dans Réglages › Lecture.", "Resolution cap: $label · higher sources stay available. Change it in Settings › Playback."),
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = 0.12f))
            .border(1.dp, colors.accent.copy(alpha = 0.35f), RoundedCornerShape(10.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
        style = Ls.type.body15.copy(fontSize = 13.sp), color = colors.soft,
    )
}

/** Ligne de la barre de filtres (`.s-chips` et son libellé `data-label` de 76 px). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChipLine(label: String, content: @Composable () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        LsText(label, Modifier.width(76.dp), style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.55.sp), color = Ls.colors.dim, uppercase = true, maxLines = 1)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
    }
}
