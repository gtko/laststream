package app.laststream.ui.screens.detail

import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion

/**
 * Paramètres du zoom d'ouverture/fermeture de fiche, calqués sur `apps/web/src/styles/motion.css`
 * (`::view-transition-group(ls-art)` : 460 ms standard ; sortie 280 ms / fondu 180 ms ease-out).
 */
object DetailZoomSpec {
    const val ENTER_MS = 460
    const val EXIT_MS = LsDurations.MED
    const val FADE_IN_MS = LsDurations.MED
    const val FADE_OUT_MS = 180
    const val MIN_SCALE = 0.22f
    const val MAX_SCALE = 0.92f
    const val FALLBACK_SCALE = 0.94f
    const val FALLBACK_OFFSET_Y = 12f
    const val ALPHA_RAMP = 0.35f
}

/** Géométrie de départ/retour d'un zoom de fiche dans son conteneur. */
data class DetailZoomGeometry(
    val initialScale: Float,
    val pivotX: Float,
    val pivotY: Float,
    val startOffsetX: Float,
    val startOffsetY: Float,
)

/** État interpolé d'une image du zoom de fiche (`graphicsLayer` : scale, translation, alpha uniquement). */
data class DetailZoomFrame(
    val scale: Float,
    val translationX: Float,
    val translationY: Float,
    val alpha: Float,
)

/** Calculs purs du zoom de fiche (sans Compose), testés unitairement. */
object DetailZoomMath {
    fun geometry(origin: Rect?, containerWidth: Float, containerHeight: Float): DetailZoomGeometry {
        if (origin == null || origin.isEmpty || containerWidth <= 0f || containerHeight <= 0f) {
            return DetailZoomGeometry(
                initialScale = DetailZoomSpec.FALLBACK_SCALE,
                pivotX = 0.5f,
                pivotY = 0.5f,
                startOffsetX = 0f,
                startOffsetY = DetailZoomSpec.FALLBACK_OFFSET_Y,
            )
        }
        val scale = maxOf(origin.width / containerWidth, origin.height / containerHeight)
            .coerceIn(DetailZoomSpec.MIN_SCALE, DetailZoomSpec.MAX_SCALE)
        val pivotX = (origin.center.x / containerWidth).coerceIn(0f, 1f)
        val pivotY = (origin.center.y / containerHeight).coerceIn(0f, 1f)
        return DetailZoomGeometry(
            initialScale = scale,
            pivotX = pivotX,
            pivotY = pivotY,
            startOffsetX = origin.center.x - containerWidth / 2f,
            startOffsetY = origin.center.y - containerHeight / 2f,
        )
    }

    fun interpolate(geometry: DetailZoomGeometry, progress: Float, reducedMotion: Boolean = false): DetailZoomFrame {
        if (reducedMotion) return DetailZoomFrame(scale = 1f, translationX = 0f, translationY = 0f, alpha = 1f)
        val p = progress.coerceIn(0f, 1f)
        return DetailZoomFrame(
            scale = geometry.initialScale + (1f - geometry.initialScale) * p,
            translationX = geometry.startOffsetX * (1f - p),
            translationY = geometry.startOffsetY * (1f - p),
            alpha = (p / DetailZoomSpec.ALPHA_RAMP).coerceIn(0f, 1f),
        )
    }
}

/** Transition d'entrée de `DetailScreen` depuis la carte d'origine (instantanée si [reducedMotion]). */
fun detailEnterTransition(
    origin: Rect?,
    containerWidth: Float,
    containerHeight: Float,
    reducedMotion: Boolean,
): EnterTransition {
    val g = DetailZoomMath.geometry(origin, containerWidth, containerHeight)
    return scaleIn(
        animationSpec = LsMotion.tween(DetailZoomSpec.ENTER_MS, LsEasing.Standard, reduced = reducedMotion),
        initialScale = g.initialScale,
        transformOrigin = TransformOrigin(g.pivotX, g.pivotY),
    ) + fadeIn(LsMotion.tween(DetailZoomSpec.FADE_IN_MS, LsEasing.Standard, reduced = reducedMotion))
}

/** Transition de fermeture de `DetailScreen` vers la carte d'origine (instantanée si [reducedMotion]). */
fun detailExitTransition(
    origin: Rect?,
    containerWidth: Float,
    containerHeight: Float,
    reducedMotion: Boolean,
): ExitTransition {
    val g = DetailZoomMath.geometry(origin, containerWidth, containerHeight)
    return scaleOut(
        animationSpec = LsMotion.tween(DetailZoomSpec.EXIT_MS, LsEasing.Standard, reduced = reducedMotion),
        targetScale = g.initialScale,
        transformOrigin = TransformOrigin(g.pivotX, g.pivotY),
    ) + fadeOut(LsMotion.tween(DetailZoomSpec.FADE_OUT_MS, LsEasing.EaseOutCss, reduced = reducedMotion))
}

/**
 * Transition de page de `MainShell` : zoom d'ouverture/fermeture quand on entre ou sort d'une fiche, fondu standard
 * 280 ms entre deux autres pages.
 */
fun pageContentTransform(
    enteringDetail: Boolean,
    exitingDetail: Boolean,
    origin: Rect?,
    containerWidth: Float,
    containerHeight: Float,
    reducedMotion: Boolean,
): ContentTransform {
    val defaultFadeIn = fadeIn(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reducedMotion))
    val defaultFadeOut = fadeOut(LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = reducedMotion))
    return when {
        enteringDetail -> {
            val enter = detailEnterTransition(origin, containerWidth, containerHeight, reducedMotion)
            ContentTransform(enter, defaultFadeOut, targetContentZIndex = 1f)
        }
        exitingDetail -> {
            val exit = detailExitTransition(origin, containerWidth, containerHeight, reducedMotion)
            ContentTransform(defaultFadeIn, exit, targetContentZIndex = -1f)
        }
        else -> defaultFadeIn togetherWith defaultFadeOut
    }
}

/** Enveloppe de zoom autonome utilisée quand [DetailScreen] reçoit directement un [origin] hors `MainShell`. */
@Composable
internal fun DetailZoomSurface(origin: Rect?, content: @Composable () -> Unit) {
    if (origin == null) {
        content()
        return
    }
    val reduced = LocalLsPerf.current.reducedMotion
    val progress = remember(origin, reduced) { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(origin, reduced) {
        if (!reduced) {
            progress.animateTo(1f, LsMotion.tween(DetailZoomSpec.ENTER_MS, LsEasing.Standard))
        }
    }
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val w = with(density) { maxWidth.toPx() }
        val h = with(density) { maxHeight.toPx() }
        val geom = remember(origin, w, h) { DetailZoomMath.geometry(origin, w, h) }
        val frame = DetailZoomMath.interpolate(geom, progress.value, reduced)
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                scaleX = frame.scale
                scaleY = frame.scale
                translationX = frame.translationX
                translationY = frame.translationY
                alpha = frame.alpha
            },
        ) { content() }
    }
}
