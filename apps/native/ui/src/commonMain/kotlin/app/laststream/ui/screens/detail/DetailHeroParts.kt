package app.laststream.ui.screens.detail

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.design.TitleLogo

/** Titre (`.f-title`) : logo du titre, sinon le nom en Sora 800. */
@Composable
internal fun FicheTitle(t: TitleSummary, screenW: Dp, compact: Boolean) {
    val metrics = Ls.metrics
    if (t.logoUrl != null) {
        TitleLogo(
            t.logoUrl, t.title,
            maxHeight = if (compact) 110.dp else 160.dp,
            maxWidth = if (metrics.isMobile) screenW * 0.8f else 480.dp,
        )
    } else {
        val size = if (metrics.isMobile) 40f else (screenW.value * 0.052f).coerceIn(40f, 76f)
        LsText(
            t.title,
            style = Ls.type.heroTitle.copy(
                fontSize = size.sp, lineHeight = 0.98.em,
                shadow = if (Ls.perf.lite) null else Shadow(Ls.colors.shade.copy(alpha = 0.5f), Offset(0f, 4f), 30f),
            ),
            color = Ls.colors.text,
        )
    }
}

/** Ligne de méta (`.f-meta`) : éléments séparés par « · », classification encadrée, heure de fin en fin de ligne. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MetaLine(detail: TitleDetail, ends: String?) {
    val colors = Ls.colors
    val type = Ls.type
    val s = Strings.current
    val parts = DetailModel.metaParts(detail, s)
    val year = detail.summary.year?.toString()
    val style = type.meta.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium)
    FlowRow(verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        var first = true
        @Composable
        fun item(content: @Composable () -> Unit) {
            val lead = !first
            first = false
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (lead) LsText("·", Modifier.padding(horizontal = 10.dp), style = style, color = colors.dim)
                content()
            }
        }
        if (year != null) item { LsText(year, style = style, color = colors.soft, maxLines = 1) }
        detail.certification?.takeIf { it.isNotBlank() }?.let { cert ->
            item {
                Box(Modifier.border(1.5.dp, colors.ink.copy(alpha = 0.6f), RoundedCornerShape(5.dp)).padding(horizontal = 8.dp, vertical = 1.dp)) {
                    LsText(cert, style = type.chip.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                }
            }
        }
        for (p in parts) {
            if (p == year) continue
            item { LsText(p, style = style, color = colors.soft, maxLines = 1) }
        }
        if (!ends.isNullOrBlank()) item { LsText(ends, style = style, color = colors.muted, maxLines = 1) }
    }
}
