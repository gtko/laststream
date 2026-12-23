package app.laststream.ui.screens.player

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.StreamSource
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

private val QUALITY_4K_START = Color(0xFFFFD166)
private val QUALITY_4K_END = Color(0xFFFF8A3D)
private val QUALITY_2K_START = Color(0xFF7EE0C3)
private val QUALITY_2K_END = Color(0xFF3FA7D6)
private val CACHED_GREEN = Color(0xFF4ADE80)

/**
 * Carte d'une source (`.src2` du sélecteur web `picker.ts` + `badges.css`) :
 * en-tête Recommandé / En cours de lecture, ligne 1 (pastille qualité colorée, taille, badges vidéo, cache),
 * ligne 2 (badges audio + langues), ligne 3 (débit · origine), ligne 4 (fichier monospace + groupe release).
 */
@Composable
internal fun SourceRow(
    source: StreamSource,
    selected: Boolean,
    recommended: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    durationSec: Double? = null,
    reason: String? = null,
) {
    val colors = Ls.colors
    val reduced = Ls.perf.reducedMotion
    val french = tx("fr", "en") == "fr"
    val meta = remember(source, durationSec, french) { SourceBadges.parse(source, durationSec, french) }
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(14.dp)
    val borderColor by animateColorAsState(
        when {
            lit -> colors.accent
            recommended -> colors.accent.copy(alpha = 0.7f)
            else -> colors.line
        },
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = reduced),
        label = "srcBorder",
    )
    val baseBg by animateColorAsState(
        if (lit) colors.surface2 else colors.bg,
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = reduced),
        label = "srcBg",
    )
    val bgModifier = sourceCardBackground(recommended, lit, baseBg, colors.bg, colors.accent)
    val accent = colors.accent
    Column(
        modifier
            .fillMaxWidth()
            .ring(LsRings.control(), 14.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .then(bgModifier)
            .border(1.dp, borderColor, shape)
            .drawBehind { if (selected) drawRect(accent, Offset.Zero, Size(3.dp.toPx(), size.height)) }
            .lsClickable(i, onClick, label = source.label)
            .padding(horizontal = 15.dp, vertical = 13.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        SourceCardBody(source, meta, selected, recommended, durationSec, french, reason)
    }
}

private fun sourceCardBackground(recommended: Boolean, lit: Boolean, baseBg: Color, bg: Color, accent: Color): Modifier =
    if (recommended && !lit) Modifier.background(Brush.linearGradient(listOf(lerp(bg, accent, 0.14f), bg)))
    else Modifier.background(baseBg)

@Composable
private fun SourceCardBody(
    source: StreamSource,
    meta: SourceMeta,
    selected: Boolean,
    recommended: Boolean,
    durationSec: Double?,
    french: Boolean,
    reason: String?,
) {
    if (recommended) RecommendedHeader(reason ?: SourceBadges.recommendationReason(source, durationSec, french))
    if (selected) CurrentSourceHeader()
    SourceLine1(meta, selected)
    if (meta.audioBadges.isNotEmpty() || meta.langBadges.isNotEmpty()) SourceLine2(meta)
    if (meta.bitrateLabel != null || meta.origin != null) SourceLine3(meta)
    if (meta.filename != null || meta.releaseGroup != null) SourceLine4(meta)
}

@Composable
private fun RecommendedHeader(reason: String) {
    val colors = Ls.colors
    Column(Modifier.fillMaxWidth().padding(bottom = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(
            tx("Recommandé", "Recommended"),
            style = Ls.type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.07.em),
            color = colors.accent,
            uppercase = true,
        )
        LsText(reason, style = Ls.type.body15.copy(fontSize = 13.5.sp, fontWeight = FontWeight.Bold), color = colors.soft, maxLines = 2)
        Spacer(Modifier.height(6.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line2))
    }
}

@Composable
private fun CurrentSourceHeader() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LsIcon(LsPlayerIcons.Check, tint = Ls.colors.accent, size = 14.dp)
        LsText(
            tx("En cours de lecture", "Now playing"),
            style = Ls.type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.06.em),
            color = Ls.colors.accent,
            uppercase = true,
        )
    }
}

@Composable
private fun SourceLine1(meta: SourceMeta, selected: Boolean) {
    val colors = Ls.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            QualityPill(meta.group, meta.qualityLabel)
            meta.sizeLabel?.let {
                LsText(it, style = Ls.type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
            }
            meta.videoBadges.forEach { TechBadge(it) }
        }
        if (meta.isCached) {
            LsText(
                tx("En cache ⚡", "Cached ⚡"),
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(CACHED_GREEN.copy(alpha = 0.08f))
                    .border(1.dp, CACHED_GREEN.copy(alpha = 0.5f), RoundedCornerShape(50))
                    .padding(horizontal = 10.dp, vertical = 3.dp),
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold),
                color = CACHED_GREEN,
                maxLines = 1,
            )
        } else {
            LsText(
                tx("Lien direct", "Direct link"),
                Modifier
                    .clip(RoundedCornerShape(50))
                    .border(1.dp, colors.line2, RoundedCornerShape(50))
                    .padding(horizontal = 10.dp, vertical = 3.dp),
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                color = colors.muted,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun QualityPill(group: QualityGroup, label: String) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(8.dp)
    val bgMod = when (group) {
        QualityGroup.Uhd4k -> Modifier.background(Brush.linearGradient(listOf(QUALITY_4K_START, QUALITY_4K_END)))
        QualityGroup.Qhd2k -> Modifier.background(Brush.linearGradient(listOf(QUALITY_2K_START, QUALITY_2K_END)))
        QualityGroup.Fhd1080 -> Modifier.background(colors.text)
        QualityGroup.Hd720 -> Modifier.background(colors.muted)
        QualityGroup.Sd, QualityGroup.Other -> Modifier.background(colors.dim)
    }
    Box(
        Modifier.defaultMinSize(minHeight = 28.dp).clip(shape).then(bgMod).padding(horizontal = 11.dp, vertical = 3.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(label, style = Ls.type.cardTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.ExtraBold), color = colors.bg, maxLines = 1)
    }
}

@Composable
private fun TechBadge(badge: SourceBadgeStyle) {
    val shape = RoundedCornerShape(6.dp)
    val bgMod = if (badge.bgEnd != null) {
        Modifier.background(Brush.horizontalGradient(listOf(badge.bg, badge.bgEnd)))
    } else {
        Modifier.background(badge.bg)
    }
    Box(
        Modifier.height(22.dp).clip(shape).then(bgMod).border(1.dp, badge.border, shape).padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(badge.label, style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = badge.fg, maxLines = 1)
    }
}

@Composable
private fun SourceLine2(meta: SourceMeta) {
    val colors = Ls.colors
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        meta.audioBadges.forEach { TechBadge(it) }
        meta.langBadges.forEach { lang ->
            LsText(
                lang,
                Modifier.clip(RoundedCornerShape(6.dp)).background(colors.onMedia.copy(alpha = 0.1f)).padding(horizontal = 9.dp, vertical = 2.dp),
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold),
                color = colors.soft,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun SourceLine3(meta: SourceMeta) {
    val colors = Ls.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        meta.bitrateLabel?.let {
            LsText(it, style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = colors.muted, maxLines = 1)
        }
        if (meta.bitrateLabel != null && meta.origin != null) {
            LsText("·", style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.muted.copy(alpha = 0.5f))
        }
        meta.origin?.let { origin ->
            LsText(
                origin,
                Modifier.clip(RoundedCornerShape(50)).background(colors.onMedia.copy(alpha = 0.08f)).padding(horizontal = 8.dp, vertical = 1.dp),
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                color = colors.soft,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun SourceLine4(meta: SourceMeta) {
    val colors = Ls.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        meta.filename?.let { name ->
            LsText(
                name,
                Modifier.weight(1f, fill = false),
                style = Ls.type.cardMeta.copy(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                color = colors.dim,
                maxLines = 1,
            )
        }
        meta.releaseGroup?.let { grp ->
            LsText(
                grp,
                Modifier.clip(RoundedCornerShape(6.dp)).border(1.dp, colors.line2, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 1.dp),
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                color = colors.dim,
                maxLines = 1,
            )
        }
    }
}

/**
 * Panneau Sources du lecteur (`.s-drawer` dans `picker.ts` + `player.css`) :
 * compteur, barre de filtres et tri (`.s-bar`), carte Recommandé en tête, puis groupes par résolution (`.src-group`).
 */
@Composable
internal fun SourcesPanel(
    sources: List<StreamSource>,
    current: StreamSource?,
    onPick: (StreamSource) -> Unit,
    durationSec: Double? = null,
    titleName: String? = null,
) {
    val colors = Ls.colors
    val french = tx("fr", "en") == "fr"
    var filters by remember { mutableStateOf(SourceFilterState()) }
    val ranked = remember(sources, durationSec) { SourceChoice.rank(sources, durationSec = durationSec) }
    val counts = remember(ranked) { SourceBadges.countByGroup(ranked) }
    val origins = remember(ranked) { SourceBadges.countByOrigin(ranked) }
    val hasCached = remember(ranked) { ranked.any { SourceBadges.parse(it, durationSec, french).isCached } }
    val hasHdr = remember(ranked) { ranked.any { SourceChoice.hdrTag(it) != null } }
    val shown = remember(ranked, filters, durationSec) { SourceBadges.applyFilters(ranked, filters, durationSec) }
    val recSource = remember(ranked, shown) {
        val top = ranked.firstOrNull()
        if (top != null && shown.any { it.id == top.id }) top else null
    }
    val rest = remember(shown, recSource) { if (recSource != null) shown.filterNot { it.id == recSource.id } else shown }
    val groups = remember(rest) { SourceBadges.groupByQuality(rest) }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (sources.isEmpty()) {
            LsText(Strings.current.noSourceForTitle, Modifier.padding(vertical = 8.dp), style = Ls.type.body15, color = colors.dim)
            return@Column
        }
        SourcesSummary(titleName = titleName, total = sources.size, shown = shown.size)
        SourcesFilterBar(filters, counts, origins, hasCached, hasHdr) { filters = it }
        if (recSource != null) {
            SourceRow(
                source = recSource,
                selected = recSource.id == current?.id,
                recommended = true,
                onClick = { onPick(recSource) },
                durationSec = durationSec,
            )
        }
        groups.forEach { (group, items) ->
            SourceGroupHeader(group.heading(french), items.size)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items.forEach { s ->
                    SourceRow(s, selected = s.id == current?.id, recommended = false, onClick = { onPick(s) }, durationSec = durationSec)
                }
            }
        }
        if (shown.isEmpty()) {
            LsText(tx("Aucune source ne correspond à ces filtres.", "No sources match these filters."), style = Ls.type.body15, color = colors.dim)
        }
        Spacer(Modifier.height(12.dp))
    }
}
