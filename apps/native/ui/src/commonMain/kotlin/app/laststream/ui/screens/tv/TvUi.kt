package app.laststream.ui.screens.tv

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvLogos
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import coil3.compose.AsyncImagePainter
import coil3.compose.rememberAsyncImagePainter

/** Remplit un gabarit du web (`{name}`, `{n}`…) : `fill("Fin à {stop}", "stop" to "21:40")`. */
internal fun fill(template: String, vararg values: Pair<String, Any>): String =
    values.fold(template) { acc, (k, v) -> acc.replace("{$k}", v.toString()) }

/** Titre de rangée (`.row-title`) avec lien « Tout voir » éventuel, aligné sur la marge. */
@Composable
internal fun SectionHeader(title: String, modifier: Modifier = Modifier, hint: String? = null, trailing: (@Composable () -> Unit)? = null) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsText(title, style = type.rowTitle, maxLines = 1)
            trailing?.invoke()
        }
        if (hint != null) LsText(hint, style = type.bodySmall, color = colors.dim, maxLines = 2)
    }
}

/** Pastille « En direct » des cartes (`.t-badge.show-live` : pleine accent, arrondie). */
@Composable
internal fun LiveBadge(text: String, modifier: Modifier = Modifier, color: Color = Color.Unspecified) {
    val colors = LocalLsColors.current
    val bg = if (color == Color.Unspecified) colors.accent else color
    Box(modifier.clip(RoundedCornerShape(999.dp)).background(bg).padding(horizontal = 10.dp, vertical = 4.dp)) {
        LsText(text, style = LocalLsType.current.tileOverlay.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold), color = colors.onAccent, maxLines = 1)
    }
}

/** Numéro de chaîne (`.ch-num`) : petite plaque. */
@Composable
internal fun ChannelNumber(num: Int) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(5.dp)
    Box(
        Modifier.heightIn(min = 18.dp).widthIn(min = 20.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(num.toString(), style = LocalLsType.current.tileOverlay.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold), color = colors.soft, maxLines = 1)
    }
}

/** Pastille de repli d'une chaîne (`.chlogo.is-fb`) : initiales + numéro éventuel sur une teinte HSL stable. */
@Composable
internal fun ChannelBadge(ch: TvChannel, modifier: Modifier = Modifier, showNum: Boolean = false, radius: Dp = 6.dp) {
    val badge = remember(ch.id, ch.name, ch.num) { TvLogos.badgeOf(ch) }
    val bg = remember(badge.hue) { Color.hsl(badge.hue.toFloat(), 0.52f, 0.32f) }
    val type = LocalLsType.current
    Box(modifier.clip(RoundedCornerShape(radius)).background(bg), contentAlignment = Alignment.Center) {
        LsText(
            badge.text,
            Modifier.padding(horizontal = 4.dp),
            style = type.tileOverlay.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold),
            color = Color.White,
            maxLines = 1,
        )
        if (showNum && badge.num.isNotEmpty()) {
            LsText(
                badge.num,
                Modifier.align(Alignment.BottomEnd).padding(end = 4.dp, bottom = 2.dp),
                style = type.tileOverlay.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold),
                color = Color.White.copy(alpha = 0.85f),
                maxLines = 1,
            )
        }
    }
}

/**
 * Logo d'une chaîne (`.chlogo`) à taille déterministe (ne s'effondre jamais en tiret blanc 0 dp) : image sur plaque
 * claire dès qu'elle est chargée, sinon pastille colorée déterministe [ChannelBadge].
 */
@Composable
internal fun ChannelLogo(
    ch: TvChannel,
    width: Dp,
    height: Dp,
    modifier: Modifier = Modifier,
    radius: Dp = 6.dp,
    showBadgeNum: Boolean = false,
) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(radius)
    val logoUrl = ch.logo?.takeIf { TvLogos.isUrl(it) }
    Box(modifier.size(width, height).clip(shape), contentAlignment = Alignment.Center) {
        if (logoUrl == null) {
            ChannelBadge(ch, Modifier.fillMaxSize(), showNum = showBadgeNum, radius = radius)
        } else {
            val painter = rememberAsyncImagePainter(logoUrl)
            val state by painter.state.collectAsState()
            val loaded = state is AsyncImagePainter.State.Success
            if (!loaded) ChannelBadge(ch, Modifier.fillMaxSize(), showNum = showBadgeNum, radius = radius)
            Box(
                Modifier.fillMaxSize()
                    .graphicsLayer { alpha = if (loaded) 1f else 0f }
                    .background(colors.textHi)
                    .padding(horizontal = 5.dp, vertical = 2.dp),
                contentAlignment = Alignment.Center,
            ) {
                Image(painter, ch.name, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            }
        }
    }
}

/** Chaîne (`.tn-chan`) : numéro, puis logo sur plaque claire (ou pastille de repli). */
@Composable
internal fun ChannelMark(ch: TvChannel, modifier: Modifier = Modifier, logoHeight: Dp = 20.dp) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ch.num?.let { ChannelNumber(it) }
        ChannelLogo(ch, width = logoHeight * 2.2f, height = logoHeight, radius = 5.dp)
    }
}

/**
 * Visuel d'un programme (`.tn-blur` + `.tn-fit`) : image du guide entière sur sa copie floutée, sinon logo de la chaîne
 * sur plaque, sinon repli typographique.
 */
@Composable
internal fun BoxScope.ProgramMedia(icon: String?, ch: TvChannel, title: String) {
    val lite = LocalLsPerf.current.lite
    when {
        icon != null -> {
            LsImage(icon, null, Modifier.matchParentSize().graphicsLayer { alpha = if (lite) 0.42f else 0.65f }.then(if (lite) Modifier else Modifier.blur(22.dp)))
            LsImage(icon, title, Modifier.matchParentSize(), contentScale = ContentScale.Fit, fallback = { CardFallbackTitle(title) })
        }
        ch.logo != null -> Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
            ChannelLogo(ch, width = 128.dp, height = 58.dp, radius = 12.dp)
        }
        else -> Box(Modifier.matchParentSize()) { CardFallbackTitle(title) }
    }
}

/** Grille qui passe à la ligne (`.tvh-grid` : colonnes d'au moins [minWidth], 22 × 18 dp d'écart), non paresseuse. */
@Composable
internal fun <T> CardGrid(items: List<T>, modifier: Modifier = Modifier, minWidth: Dp = 280.dp, gap: Dp = 18.dp, content: @Composable (T) -> Unit) {
    BoxWithConstraints(modifier.fillMaxWidth().padding(horizontal = LocalLsMetrics.current.gutter)) {
        val cols = ((maxWidth + gap) / (minWidth + gap)).toInt().coerceAtLeast(1)
        Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
            items.chunked(cols).forEach { line ->
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    line.forEach { Box(Modifier.weight(1f)) { content(it) } }
                    repeat(cols - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** Message centré d'un onglet vide ou en erreur (`.row-msg`). */
@Composable
internal fun TvMessage(text: String, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(horizontal = LocalLsMetrics.current.gutter, vertical = 24.dp)) {
        LsText(text, style = LocalLsType.current.body15, color = LocalLsColors.current.muted)
    }
}

/** Fond d'un visuel 16:9 sans image (`linear-gradient(160deg, surface-3, surface-low)`). */
@Composable
internal fun Modifier.mediaBackdrop(): Modifier {
    val colors = LocalLsColors.current
    return this.background(androidx.compose.ui.graphics.Brush.linearGradient(listOf(colors.surface3, colors.surfaceLow)))
}
