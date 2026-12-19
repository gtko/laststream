package app.laststream.ui.design

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImagePainter
import coil3.compose.rememberAsyncImagePainter

/** Tailles TMDB et miniature floue (port de ui/imgProgressive.ts et ui/perf.ts). Fonctions pures, testées. */
object TmdbImages {
    private val TMDB = Regex("""^(https://image\.tmdb\.org/t/p/)(w\d+|original)(/[^?#]+\.jpe?g)$""", RegexOption.IGNORE_CASE)
    private val TINY = setOf("w45", "w92", "w154")
    private val STEP_DOWN = mapOf("original" to "w1280", "w1280" to "w780", "w780" to "w500", "w500" to "w342")

    /** Miniature de 92 px à montrer avant [src] (null si l'image n'en a pas besoin : logo PNG, petite taille, autre hôte). */
    fun placeholderFor(src: String): String? {
        val m = TMDB.matchEntire(src) ?: return null
        if (m.groupValues[2].lowercase() in TINY) return null
        return m.groupValues[1] + "w92" + m.groupValues[3]
    }

    /** Taille réellement demandée : l'original au-delà de 2560 px d'écran seulement, une taille en dessous en mode lite. */
    fun size(size: String, lite: Boolean, screenPx: Int): String {
        var s = if (size == "original" && screenPx <= 2560) "w1280" else size
        if (lite) s = STEP_DOWN[s] ?: s
        return s
    }

    /** Adresse TMDB d'un chemin (`/abc.jpg`) à la taille voulue. */
    fun url(path: String, size: String): String = "https://image.tmdb.org/t/p/$size$path"
}

/** Fond d'une zone image vide (`linear-gradient(160deg, --surface-3, --surface-low)`). */
@Composable
fun Modifier.mediaPlaceholder(): Modifier {
    val colors = LocalLsColors.current
    return drawBehind {
        // 160° CSS : vers le bas, légèrement vers la droite.
        val dx = size.height * 0.364f / 2f
        drawRect(Brush.linearGradient(listOf(colors.surface3, colors.surfaceLow), Offset(size.width / 2 - dx, 0f), Offset(size.width / 2 + dx, size.height)))
    }
}

/**
 * Image en deux temps (ui/imgProgressive.ts) : la miniature TMDB de 92 px, souvent en cache, s'affiche tout de suite
 * (agrandie, donc floue, sans filtre de flou coûteux), puis la bonne taille se pose en fondu (`img.m-img`, 420 ms).
 * Sans image ou en erreur : dégradé de fond et [fallback] (titre en Sora, `.card-fallback`).
 *
 * @param painter image déjà chargée (galerie, ressources) : remplace [url].
 * @param background dégradé de fond sous l'image ; faux quand une autre image est dessous (fond de la fiche posé sur
 *   l'affiche de la vignette d'origine pendant son chargement).
 */
@Composable
fun LsImage(
    url: String?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    painter: Painter? = null,
    contentScale: ContentScale = ContentScale.Crop,
    alignment: Alignment = Alignment.Center,
    fallback: (@Composable BoxScope.() -> Unit)? = null,
    background: Boolean = true,
) {
    Box(if (background) modifier.mediaPlaceholder() else modifier) {
        when {
            painter != null -> Image(painter, contentDescription, Modifier.matchParentSize(), alignment, contentScale)
            url != null -> RemoteImage(url, contentDescription, contentScale, alignment, fallback)
            fallback != null -> fallback()
        }
    }
}

/** Image distante : miniature floue dessous, puis la bonne taille en fondu ; [fallback] en cas d'erreur. */
@Composable
private fun BoxScope.RemoteImage(
    url: String,
    contentDescription: String?,
    contentScale: ContentScale,
    alignment: Alignment,
    fallback: (@Composable BoxScope.() -> Unit)?,
) {
    val perf = LocalLsPerf.current
    val low = TmdbImages.placeholderFor(url)
    val main = rememberAsyncImagePainter(url)
    val state by main.state.collectAsState()
    val loaded = state is AsyncImagePainter.State.Success
    val alpha by animateFloatAsState(
        if (loaded) 1f else 0f,
        LsMotion.tween(LsDurations.IMG_FADE, LsEasing.Standard, reduced = perf.reducedMotion), label = "imgFade",
    )
    // La miniature reste dessous tant que la grande n'est pas entièrement posée, puis sort de la composition.
    if (low != null && alpha < 1f) {
        Image(rememberAsyncImagePainter(low), null, Modifier.matchParentSize(), alignment, contentScale)
    }
    Image(main, contentDescription, Modifier.matchParentSize().graphicsLayer { this.alpha = alpha }, alignment, contentScale)
    if (state is AsyncImagePainter.State.Error && fallback != null) fallback()
}

/** Repli d'affiche sans image : titre en bas à gauche (`.card-fallback`). */
@Composable
fun BoxScope.CardFallbackTitle(title: String) {
    LsText(title, Modifier.align(Alignment.BottomStart).padding(12.dp), style = LocalLsType.current.fallback, maxLines = 4)
}
