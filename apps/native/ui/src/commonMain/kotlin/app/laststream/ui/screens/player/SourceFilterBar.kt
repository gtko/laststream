package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

/** Compteur de sources en tête du tiroir (`.drawer-text` dans `picker.ts`). */
@Composable
internal fun SourcesSummary(titleName: String?, total: Int, shown: Int) {
    val colors = Ls.colors
    val plural = if (total > 1) "s" else ""
    val count = "$total source$plural" + if (shown != total) tx(" ($shown affichées)", " ($shown shown)") else ""
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!titleName.isNullOrBlank()) {
            LsText(titleName, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
            LsText("·", style = Ls.type.body15.copy(fontSize = 14.sp), color = colors.muted)
        }
        LsText(count, style = Ls.type.body15.copy(fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold), color = colors.muted, maxLines = 1)
    }
}

/** Barre de filtres et de tri du panneau Sources (`.s-bar` dans `picker.ts` + `player.css`). */
@Composable
internal fun SourcesFilterBar(
    filters: SourceFilterState,
    counts: Map<QualityGroup, Int>,
    origins: List<Pair<String, Int>>,
    hasCached: Boolean,
    hasHdr: Boolean,
    onChange: (SourceFilterState) -> Unit,
) {
    val colors = Ls.colors
    val resGroups = listOf(QualityGroup.Uhd4k, QualityGroup.Qhd2k, QualityGroup.Fhd1080, QualityGroup.Hd720, QualityGroup.Sd)
        .filter { (counts[it] ?: 0) > 0 }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.bg)
            .border(1.dp, colors.line, RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (resGroups.isNotEmpty()) {
            ResolutionFilterRow(resGroups, counts, filters, onChange)
        }
        LangFilterRow(filters, onChange)
        if (origins.size > 1) OriginFilterRow(origins, filters, onChange)
        if (hasCached || hasHdr || filters.active) DisplayFilterRow(hasCached, hasHdr, filters, onChange)
        SortFilterRow(filters, onChange)
    }
}

@Composable
private fun ResolutionFilterRow(
    groups: List<QualityGroup>,
    counts: Map<QualityGroup, Int>,
    filters: SourceFilterState,
    onChange: (SourceFilterState) -> Unit,
) {
    FilterChipRow(tx("Résolution", "Resolution")) {
        groups.forEach { g ->
            val on = g in filters.resolutions
            SourceFilterChip(g.chipLabel, count = counts[g], selected = on) {
                onChange(filters.copy(resolutions = if (on) filters.resolutions - g else filters.resolutions + g))
            }
        }
    }
}

@Composable
private fun LangFilterRow(filters: SourceFilterState, onChange: (SourceFilterState) -> Unit) {
    FilterChipRow(tx("Langue", "Language")) {
        listOf("VF" to "VF", "VO" to "VO", "MULTI" to "Multi").forEach { (key, lbl) ->
            val on = key in filters.langs
            SourceFilterChip(lbl, selected = on) {
                onChange(filters.copy(langs = if (on) filters.langs - key else filters.langs + key))
            }
        }
    }
}

@Composable
private fun OriginFilterRow(origins: List<Pair<String, Int>>, filters: SourceFilterState, onChange: (SourceFilterState) -> Unit) {
    FilterChipRow(tx("Origine", "Origin")) {
        origins.take(8).forEach { (name, count) ->
            val on = name in filters.origins
            SourceFilterChip(name, count = count, selected = on) {
                onChange(filters.copy(origins = if (on) filters.origins - name else filters.origins + name))
            }
        }
    }
}

@Composable
private fun DisplayFilterRow(hasCached: Boolean, hasHdr: Boolean, filters: SourceFilterState, onChange: (SourceFilterState) -> Unit) {
    FilterChipRow(tx("Affichage", "Display")) {
        if (hasCached) {
            SourceFilterChip(tx("Cache uniquement ⚡", "Cached only ⚡"), selected = filters.cachedOnly) {
                onChange(filters.copy(cachedOnly = !filters.cachedOnly))
            }
        }
        if (hasHdr) {
            SourceFilterChip("HDR", selected = filters.hdrOnly) {
                onChange(filters.copy(hdrOnly = !filters.hdrOnly))
            }
        }
        if (filters.active) {
            SourceFilterChip(tx("Réinitialiser", "Reset"), selected = false) {
                onChange(SourceFilterState(sort = filters.sort))
            }
        }
    }
}

@Composable
private fun SortFilterRow(filters: SourceFilterState, onChange: (SourceFilterState) -> Unit) {
    FilterChipRow(tx("Trier par", "Sort by")) {
        listOf(
            SourceSort.Recommended to tx("Recommandé", "Recommended"),
            SourceSort.Quality to tx("Qualité", "Quality"),
            SourceSort.Size to tx("Taille", "Size"),
            SourceSort.Bitrate to tx("Débit", "Bitrate"),
        ).forEach { (key, lbl) ->
            SourceFilterChip(lbl, selected = filters.sort == key) { onChange(filters.copy(sort = key)) }
        }
    }
}

@Composable
private fun FilterChipRow(label: String, chips: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(
            label,
            Modifier.width(82.dp),
            style = Ls.type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.05.em),
            color = Ls.colors.dim,
            uppercase = true,
            maxLines = 1,
        )
        FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            chips()
        }
    }
}

@Composable
private fun SourceFilterChip(label: String, count: Int? = null, selected: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(50)
    Row(
        Modifier
            .defaultMinSize(minHeight = 32.dp)
            .ring(LsRings.control(), 16.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .background(if (selected) colors.primary else Color.Transparent)
            .border(1.dp, if (selected) colors.primary else if (lit) colors.accent else colors.line2, shape)
            .lsClickable(i, onClick, label = label)
            .padding(horizontal = 12.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        val fg = if (selected) colors.onPrimary else if (lit) colors.text else colors.muted
        LsText(label, style = Ls.type.cardMeta.copy(fontSize = 12.5.sp, fontWeight = FontWeight.Bold), color = fg, maxLines = 1)
        if (count != null) {
            LsText(count.toString(), style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold), color = fg.copy(alpha = 0.75f), maxLines = 1)
        }
    }
}

/** En-tête d'un groupe de résolution (`.src-group` dans `picker.ts`). */
@Composable
internal fun SourceGroupHeader(title: String, count: Int) {
    val colors = Ls.colors
    Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(title, style = Ls.type.cardTitle.copy(fontSize = 14.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        LsText(
            count.toString(),
            Modifier.clip(RoundedCornerShape(50)).background(colors.onMedia.copy(alpha = 0.08f)).padding(horizontal = 7.dp, vertical = 1.dp),
            style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold),
            color = colors.muted,
            maxLines = 1,
        )
    }
}
