package app.laststream.ui.screens.player

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

/**
 * Ligne d'une source (`.lp-opt` du panneau Sources) : libellé, qualité, taille, origine ; choisie = fond clair et coche,
 * recommandée = pastille. Utilisée par la fiche (choix avant lecture) et par le lecteur (changer de source).
 */
@Composable
internal fun SourceRow(source: StreamSource, selected: Boolean, recommended: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    val type = Ls.type
    val metrics = Ls.metrics
    val i = rememberLsInteraction()
    val active = i.state.hoverVisible || i.state.ringVisible
    val bg by animateColorAsState(
        when {
            active -> colors.ink.copy(alpha = 0.1f)
            selected -> colors.ink.copy(alpha = 0.08f)
            else -> Color.Transparent
        },
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = Ls.perf.reducedMotion), label = "srcBg",
    )
    val ring = LsRings.control().let { it.copy(offset = (-it.width.value).dp) }
    val french = tx("fr", "en") == "fr"
    val detail = listOfNotNull(
        SourceChoice.sizeLabel(source.sizeBytes, french),
        source.origin.takeIf { it.isNotBlank() },
        source.language?.uppercase(),
    ).joinToString(" · ")
    Row(
        modifier
            .fillMaxWidth()
            .ring(ring, 14.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(14.dp))
            .background(bg)
            .lsClickable(i, onClick, label = source.label)
            .defaultMinSize(minHeight = if (metrics.isTv) 64.dp else 56.dp)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(source.filename ?: source.label, style = type.body15.copy(fontSize = 15.5.sp, fontWeight = FontWeight.SemiBold), color = if (selected) colors.text else colors.soft, maxLines = 2)
            if (detail.isNotEmpty()) LsText(detail, style = type.cardMeta.copy(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), color = colors.dim, maxLines = 1)
        }
        if (recommended) Badge(tx("Recommandée", "Recommended"), accent = true)
        SourceChoice.qualityTag(source)?.let { Badge(it) }
        if (selected) LsIcon(LsPlayerIcons.Check, tint = colors.accent, size = 20.dp)
    }
}

@Composable
private fun Badge(text: String, accent: Boolean = false) {
    val colors = Ls.colors
    LsText(
        text,
        Modifier.clip(RoundedCornerShape(50)).background(if (accent) colors.accent.copy(alpha = 0.16f) else colors.ink.copy(alpha = 0.1f)).padding(horizontal = 8.dp, vertical = 2.dp),
        style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold),
        color = if (accent) colors.accent else colors.muted,
        maxLines = 1,
    )
}
