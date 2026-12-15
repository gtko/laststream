package app.laststream.ui.design

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImagePainter
import coil3.compose.rememberAsyncImagePainter
import kotlin.math.roundToInt

/** Ton d'un logo de titre mesuré sur le fond sombre (ui/logoContrast.ts). */
enum class LogoTone { Normal, Dark, Dim }

/** Mesure et correction des logos trop sombres. Fonctions pures, testées. */
object LogoContrast {
    /** Luminance moyenne sous laquelle on inverse (quasi noir). */
    const val DARK_MAX = 0.22

    /** …et sous laquelle on ajoute un halo (sombre mais coloré). */
    const val DIM_MAX = 0.38

    /** Luminance moyenne (0 noir, 1 blanc) des pixels assez opaques, pixels ARGB ; null si l'image est vide. */
    fun opaqueLuminance(argb: IntArray): Double? {
        var sum = 0.0
        var weight = 0.0
        for (p in argb) {
            val a = ((p ushr 24) and 0xFF) / 255.0
            if (a < 0.5) continue
            val lum = (0.2126 * ((p shr 16) and 0xFF) + 0.7152 * ((p shr 8) and 0xFF) + 0.0722 * (p and 0xFF)) / 255.0
            sum += lum * a
            weight += a
        }
        return if (weight > 0) sum / weight else null
    }

    fun toneOf(lum: Double?): LogoTone = when {
        lum == null -> LogoTone.Normal
        lum < DARK_MAX -> LogoTone.Dark
        lum < DIM_MAX -> LogoTone.Dim
        else -> LogoTone.Normal
    }

    /** Même logo en petite taille pour la mesure (TMDB sert toutes les tailles sur le même chemin). */
    fun probeUrl(src: String): String = src.replace(Regex("""(image\.tmdb\.org/t/p/)(w\d+|original)/"""), "$1w185/")

    /**
     * `filter: invert(1) hue-rotate(180deg)` : noir → blanc, rouge sombre → rouge clair (la teinte est gardée).
     * hue-rotate(180°) de la spécification Filter Effects, appliqué après l'inversion : M = -H, décalage 255 (les lignes
     * de H somment à 1).
     */
    val invertKeepHue: ColorFilter by lazy {
        val h = floatArrayOf(
            -0.574f, 1.430f, 0.144f,
            0.426f, 0.430f, 0.144f,
            0.426f, 1.430f, -0.856f,
        )
        ColorFilter.colorMatrix(
            ColorMatrix(
                floatArrayOf(
                    -h[0], -h[1], -h[2], 0f, 255f,
                    -h[3], -h[4], -h[5], 0f, 255f,
                    -h[6], -h[7], -h[8], 0f, 255f,
                    0f, 0f, 0f, 1f, 0f,
                ),
            ),
        )
    }

    /** Mesure un logo déjà décodé : dessiné en 96 px de large, pixels lus, luminance moyenne. */
    fun measure(painter: Painter, density: Density): LogoTone {
        val intrinsic = painter.intrinsicSize
        if (intrinsic.width <= 0f || intrinsic.height <= 0f || intrinsic.width.isInfinite()) return LogoTone.Normal
        val w = minOf(96, intrinsic.width.roundToInt().coerceAtLeast(1))
        val h = (w * intrinsic.height / intrinsic.width).roundToInt().coerceIn(1, 512)
        val bitmap = ImageBitmap(w, h)
        CanvasDrawScope().draw(density, LayoutDirection.Ltr, Canvas(bitmap), Size(w.toFloat(), h.toFloat())) {
            with(painter) { draw(size) }
        }
        val px = IntArray(w * h)
        bitmap.readPixels(px)
        return toneOf(opaqueLuminance(px))
    }
}

/**
 * Logo du titre (`.logo-img`) : contenu à gauche et en bas, hauteur bornée. Un logo trop sombre pour le fond sombre est
 * corrigé comme ui/logoContrast.ts : quasi noir → inversé en gardant la teinte, sombre coloré → liseré clair.
 * Ambiance claire ou mode lite : jamais corrigé (le web n'y touche pas non plus).
 */
@Composable
fun TitleLogo(
    url: String?,
    contentDescription: String,
    modifier: Modifier = Modifier,
    maxHeight: Dp = LocalLsMetrics.current.heroLogoHeight,
    maxWidth: Dp = 560.dp,
    painter: Painter? = null,
    alignment: Alignment = Alignment.BottomStart,
) {
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val density = LocalDensity.current
    val p = painter ?: rememberAsyncImagePainter(url)
    var tone by remember(url, painter) { mutableStateOf(LogoTone.Normal) }
    if (painter == null) {
        val state by (p as AsyncImagePainter).state.collectAsState()
        val s = state
        LaunchedEffect(s, colors.isLight, perf.lite) {
            tone = if (s is AsyncImagePainter.State.Success && !colors.isLight && !perf.lite) LogoContrast.measure(s.painter, density) else LogoTone.Normal
        }
    } else {
        LaunchedEffect(painter, colors.isLight, perf.lite) {
            tone = if (!colors.isLight && !perf.lite) LogoContrast.measure(painter, density) else LogoTone.Normal
        }
    }
    val halo = colors.ink.copy(alpha = 0.6f)
    val haloFilter = remember(halo) { ColorFilter.tint(halo) }
    Box(modifier.heightIn(max = maxHeight).widthIn(max = maxWidth)) {
        Image(
            painter = p,
            contentDescription = contentDescription,
            alignment = alignment,
            contentScale = ContentScale.Fit,
            colorFilter = if (tone == LogoTone.Dark) LogoContrast.invertKeepHue else null,
            modifier = Modifier.heightIn(max = maxHeight).widthIn(max = maxWidth).then(
                if (tone == LogoTone.Dim) {
                    // Liseré clair d'1 dp autour du tracé (drop-shadow 0 0 1px du web), sans flou.
                    Modifier.drawWithContent {
                        val o = 1.dp.toPx()
                        for ((dx, dy) in listOf(o to 0f, -o to 0f, 0f to o, 0f to -o)) {
                            translate(dx, dy) {
                                with(p) { draw(size, colorFilter = haloFilter) }
                            }
                        }
                        drawContent()
                    }
                } else Modifier,
            ),
        )
    }
}
