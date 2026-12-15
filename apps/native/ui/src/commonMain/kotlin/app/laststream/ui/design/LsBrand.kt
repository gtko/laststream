package app.laststream.ui.design

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Icône teintée (`currentColor` du web). Taille par défaut 22 dp, comme `svg { width: 22px }`. */
@Composable
fun LsIcon(icon: ImageVector, modifier: Modifier = Modifier, tint: Color = Color.Unspecified, size: Dp = 22.dp, contentDescription: String? = null) {
    val c = if (tint.isSpecified) tint else LocalLsColors.current.text
    val filter = remember(c) { ColorFilter.tint(c) }
    Image(rememberVectorPainter(icon), contentDescription, modifier.size(size), colorFilter = filter)
}

/**
 * Logo (fragments.ts `brandMark`) : carré arrondi accent, triangle de lecture couleur du fond, trois barres accent.
 * Dessiné au canevas (viewBox 120×120), il suit l'ambiance.
 */
@Composable
fun LogoMark(modifier: Modifier = Modifier, size: Dp = 32.dp) {
    val colors = LocalLsColors.current
    Canvas(modifier.size(size)) {
        val k = this.size.width / 120f
        drawRoundRect(colors.accent, size = this.size, cornerRadius = CornerRadius(28f * k))
        val play = Path().apply {
            moveTo(42f * k, 30f * k); lineTo(92f * k, 60f * k); lineTo(42f * k, 90f * k); close()
        }
        drawPath(play, colors.bg)
        for (y in listOf(44f, 57.5f, 71f)) drawRect(colors.accent, Offset(38f * k, y * k), Size(60f * k, 5f * k))
    }
}

/** Mot « laststream » : « stream » à l'accent (`.wordmark`, `.wm-accent`). */
@Composable
fun Wordmark(modifier: Modifier = Modifier, style: TextStyle = LocalLsType.current.wordmark) {
    val colors = LocalLsColors.current
    val text = remember(colors) {
        buildAnnotatedString {
            append("last")
            withStyle(SpanStyle(color = colors.accent)) { append("stream") }
        }
    }
    LsText(text, modifier, style = style, color = colors.text, maxLines = 1)
}

/** Logo + mot, comme `.brand`. */
@Composable
fun Brand(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = androidx.compose.ui.Alignment.CenterVertically, horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(10.dp)) {
        LogoMark()
        Wordmark()
    }
}
