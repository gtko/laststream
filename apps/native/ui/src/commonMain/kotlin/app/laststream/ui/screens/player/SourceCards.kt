package app.laststream.ui.screens.player

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.StreamSource
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

/** Pastille de filtre du sélecteur (`.s-chip`) : contour, choisie = pleine accent. */
@Composable
internal fun SChip(label: String, on: Boolean, count: Int? = null, dashed: Boolean = false, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val spec = LsMotion.tween<Color>(LsDurations.FAST, LsEasing.Standard, reduced = Ls.perf.reducedMotion)
    val bg by animateColorAsState(if (on) colors.accent else Color.Transparent, spec, label = "schipBg")
    val border by animateColorAsState(if (on || lit) colors.accent else colors.line2, spec, label = "schipBorder")
    val fg = chipFg(on, lit, colors.onAccent, colors.text, colors.muted)
    val edge = if (dashed && !on) colors.line3 else border
    val shape = RoundedCornerShape(50)
    Row(
        Modifier
            .ring(LsRings.control(), 17.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(bg).border(1.dp, edge, shape)
            .lsClickable(i, onClick, label = label)
            .defaultMinSize(minHeight = 34.dp).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LsText(label, style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = fg, maxLines = 1)
        if (count != null) LsText("$count", style = Ls.type.contLeft.copy(fontSize = 11.sp), color = fg.copy(alpha = 0.75f), maxLines = 1)
    }
}

/** Barre de filtres (`.s-bar`) : résolution, langue, origine, affichage, tri. */
@Composable
internal fun PickerBar(all: List<StreamSource>, st: PickerState) {
    val colors = Ls.colors
    val f = st.filters
    val counts = all.groupingBy { SourceFacts.group(it) }.eachCount()
    val origins = SourceFacts.origins(all)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.bg).border(1.dp, colors.line, RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ChipLine(tx("Résolution", "Resolution")) {
            SourceGroup.entries.filter { it != SourceGroup.Other && (counts[it] ?: 0) > 0 }.forEach { g ->
                SChip(g.label, g in f.groups, counts[g]) { st.filters = f.copy(groups = f.groups.toggle(g)) }
            }
        }
        ChipLine(tx("Langue", "Language")) {
            LangFilter.entries.forEach { l -> SChip(l.label, l in f.langs) { st.filters = f.copy(langs = f.langs.toggle(l)) } }
        }
        if (origins.size > 1) ChipLine(tx("Origine", "Origin")) {
            origins.take(8).forEach { (name, n) -> SChip(name, name in f.origins, n) { st.filters = f.copy(origins = f.origins.toggle(name)) } }
        }
        ChipLine(tx("Affichage", "Show")) {
            SChip(tx("Cache uniquement ⚡", "Cached only ⚡"), f.cachedOnly) { st.filters = f.copy(cachedOnly = !f.cachedOnly) }
            SChip("HDR", f.hdrOnly) { st.filters = f.copy(hdrOnly = !f.hdrOnly) }
            if (f.active) SChip(tx("Réinitialiser", "Reset"), false, dashed = true) { st.filters = SourceFilters() }
        }
        ChipLine(tx("Trier par", "Sort by")) {
            SourceSort.entries.forEach { k -> SChip(sortLabel(k), st.sort == k) { st.sort = k } }
        }
    }
}

private fun chipFg(on: Boolean, lit: Boolean, onAccent: Color, text: Color, muted: Color): Color = when {
    on -> onAccent
    lit -> text
    else -> muted
}

private fun <T> Set<T>.toggle(v: T): Set<T> = if (v in this) this - v else this + v

internal fun sortLabel(k: SourceSort): String = when (k) {
    SourceSort.Recommended -> tx("Recommandé", "Recommended")
    SourceSort.Quality -> tx("Qualité", "Quality")
    SourceSort.Size -> tx("Taille", "Size")
    SourceSort.Bitrate -> tx("Débit", "Bitrate")
}

/** Pastille de qualité (`.q`, `.q-2160p` en dégradé or). */
@Composable
private fun QualityBadge(s: StreamSource) {
    val colors = Ls.colors
    val g = SourceFacts.group(s)
    val bg: Brush = when (g) {
        SourceGroup.Uhd -> Brush.linearGradient(listOf(Color(0xFFFFD166), Color(0xFFFF8A3D)))
        SourceGroup.Qhd -> Brush.linearGradient(listOf(Color(0xFF7EE0C3), Color(0xFF3FA7D6)))
        SourceGroup.Fhd -> Brush.linearGradient(listOf(colors.text, colors.text))
        SourceGroup.Hd -> Brush.linearGradient(listOf(colors.muted, colors.muted))
        else -> Brush.linearGradient(listOf(colors.dim, colors.dim))
    }
    LsText(
        SourceChoice.qualityTag(s) ?: "?",
        Modifier.clip(RoundedCornerShape(8.dp)).background(bg).defaultMinSize(minHeight = 28.dp).padding(horizontal = 11.dp, vertical = 3.dp),
        style = Ls.type.rowTitle.copy(fontSize = 16.sp, fontWeight = FontWeight.ExtraBold), color = colors.bg, maxLines = 1,
    )
}

@Composable
private fun Pill(text: String, fg: Color, border: Color, bg: Color = Color.Transparent, radius: Int = 6) {
    LsText(
        text,
        Modifier.clip(RoundedCornerShape(radius.dp)).background(bg).border(1.dp, border, RoundedCornerShape(radius.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
        style = Ls.type.contLeft.copy(fontSize = 11.5.sp, fontWeight = FontWeight.ExtraBold), color = fg, maxLines = 1,
    )
}

/**
 * Carte d'une source (`.src2`) : qualité, taille, type, HDR, codec, statut ; audio et langues ; débit et origine ; nom de
 * fichier. Recommandée : bandeau « Recommandé » et sa raison, dégradé accent ; en cours : liseré accent à gauche.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SourceCard(s: StreamSource, budget: SourceBudget, isRec: Boolean, isCurrent: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(14.dp)
    val border = cardBorder(lit, isRec, colors.accent, colors.line)
    val bg = cardBrush(lit, isRec, colors.accent, colors.surface2, colors.bg)
    val accent = colors.accent
    Column(
        Modifier.fillMaxWidth()
            .ring(LsRings.control(), 14.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(bg).border(1.dp, border, shape)
            .drawBehind { if (isCurrent) drawRect(accent, Offset.Zero, Size(3.dp.toPx(), size.height)) }
            .lsClickable(i, onClick, label = s.filename ?: s.label)
            .padding(horizontal = 15.dp, vertical = 13.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        if (isRec) RecHead(SourceFacts.reason(s, budget.minutes))
        if (isCurrent) LsText(tx("En cours de lecture", "Now playing"), style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.66.sp), color = colors.accent, uppercase = true)
        CardLines(s, budget)
        if (aboveCap(s, budget)) {
            LsText(tx("Au-dessus du plafond (${budget.maxHeight}p)", "Above the cap (${budget.maxHeight}p)"), style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.warning)
        }
    }
}

@Composable
private fun RecHead(why: String) {
    val colors = Ls.colors
    Column(Modifier.fillMaxWidth().drawBehind { drawLine(colors.line2, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx()) }.padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(tx("Recommandé", "Recommended"), style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.77.sp), color = colors.accent, uppercase = true)
        LsText(why, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.soft)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardLines(s: StreamSource, budget: SourceBudget) {
    val colors = Ls.colors
    val gap = Arrangement.spacedBy(8.dp)
    FlowRow(horizontalArrangement = gap, verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        QualityBadge(s)
        SourceChoice.sizeLabel(s.sizeBytes, tx("fr", "en") == "fr")?.let { LsText(it, style = Ls.type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.ExtraBold), color = colors.text) }
        SourceFacts.sourceType(s)?.let { LsText(it, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.ExtraBold), color = colors.soft) }
        SourceFacts.hdr(s).forEach { Pill(it, Color(0xFF6EC6FF), Color(0xFF6EC6FF)) }
        SourceFacts.codec(s)?.let { LsText(it, style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.dim) }
        if (SourceFacts.cached(s)) Pill(tx("En cache ⚡", "Cached ⚡"), colors.success, colors.success.copy(alpha = 0.5f), colors.success.copy(alpha = 0.08f), 50)
    }
    val audio = SourceFacts.audio(s)
    val langs = SourceFacts.langs(s)
    if (audio.isNotEmpty() || langs.isNotEmpty()) FlowRow(horizontalArrangement = gap, verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        if (audio.isNotEmpty()) LsText(audio, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.soft)
        langs.forEach { Pill(it, colors.soft, Color.Transparent, colors.onMedia.copy(alpha = 0.1f)) }
    }
    val meta = listOfNotNull(SourceFacts.bitrateLabel(s, budget.minutes), s.origin.takeIf { it.isNotBlank() })
    if (meta.isNotEmpty()) LsText(meta.joinToString("  ·  "), style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = colors.muted, maxLines = 1)
    val file = s.filename
    if (file != null || s.releaseGroup != null) Row(verticalAlignment = Alignment.CenterVertically) {
        if (file != null) LsText(truncName(file), Modifier.weight(1f, fill = false), style = Ls.type.contLeft.copy(fontSize = 12.sp, fontFamily = FontFamily.Monospace), color = colors.dim, maxLines = 1)
        s.releaseGroup?.let { Spacer(Modifier.width(8.dp)); Pill(it, colors.dim, colors.line2) }
    }
}

private fun cardBorder(lit: Boolean, isRec: Boolean, accent: Color, line: Color): Color = when {
    lit -> accent
    isRec -> accent.copy(alpha = 0.7f)
    else -> line
}

private fun cardBrush(lit: Boolean, isRec: Boolean, accent: Color, surface2: Color, bg: Color): Brush = when {
    lit -> Brush.linearGradient(listOf(surface2, surface2))
    isRec -> Brush.linearGradient(listOf(accent.copy(alpha = 0.14f).compositeOn(bg), bg, bg))
    else -> Brush.linearGradient(listOf(bg, bg))
}

/** Source au-dessus du plafond de résolution réglé. */
internal fun aboveCap(s: StreamSource, budget: SourceBudget): Boolean = budget.maxHeight > 0 && SourceChoice.heightOf(s) > budget.maxHeight

/** Nom de fichier raccourci au milieu (`truncName` du web : 40 + … + 14). */
internal fun truncName(name: String): String = if (name.length <= 56) name else name.take(40) + "…" + name.takeLast(14)

private fun Color.compositeOn(under: Color): Color {
    val a = alpha
    return Color(red * a + under.red * (1 - a), green * a + under.green * (1 - a), blue * a + under.blue * (1 - a), 1f)
}
