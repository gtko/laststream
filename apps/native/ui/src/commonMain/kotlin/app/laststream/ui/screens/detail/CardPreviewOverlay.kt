package app.laststream.ui.screens.detail

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRoundButton

private val PreviewMediaAlignment = BiasAlignment(0f, -0.5f)
private val ShortStageHeight = 360.dp

/** Sous cette hauteur, la note laisse sa place au titre et aux boutons. */
private val ShortScoreHeight = 280.dp

internal data class PreviewPlaybackState(
    val muted: Boolean,
    val inlineActive: Boolean,
)

internal class PreviewCallbacks(
    val onOpen: (TitleSummary) -> Unit,
    val onPlayTrailer: (String) -> Unit,
    val onDismiss: () -> Unit,
    val onToggleMute: () -> Unit,
    val onTrailerFailed: () -> Unit,
)

internal data class PreviewBodyLayout(
    val showOverview: Boolean,
    val showScore: Boolean,
    val overviewMaxLines: Int,
    val logoMaxHeight: Dp,
    val logoMaxWidth: Dp,
    val spacing: Dp,
    val largeTitle: Boolean,
)

/**
 * Aperçu enrichi d'une carte (parité Tauri `tvPeek.css` / `styles.css`) :
 * - Bureau large et TV : bandeau cinématique plein cadre en haut de fenêtre (`#tv-peek`) ;
 * - Tablette : carte flottante `.hc` à vignette 16:9 non écrasée + corps dessous.
 */
@Composable
fun CardPreview(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    stageHeight: Dp = 440.dp,
    onHoverChange: ((Boolean) -> Unit)? = null,
) {
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val hoverSource = rememberPreviewHover(onHoverChange)
    val progress = rememberEnterProgress(state.title.id, perf.reducedMotion)
    var trailerMuted by remember(state.title.id, state.title.type) { mutableStateOf(true) }
    var trailerFailed by remember(state.title.id, state.title.type, state.trailerKey) { mutableStateOf(false) }
    val playback = PreviewPlaybackState(
        muted = trailerMuted,
        inlineActive = state.trailerActive && state.trailerKey != null && !trailerFailed,
    )
    val callbacks = PreviewCallbacks(
        onOpen = onOpen,
        onPlayTrailer = onPlayTrailer,
        onDismiss = onDismiss,
        onToggleMute = { trailerMuted = !trailerMuted },
        onTrailerFailed = { trailerFailed = true },
    )
    if (metrics.hasRail || metrics.hasTopNav) {
        CinemaPeekBanner(state, stageHeight, progress, hoverSource, playback, callbacks, modifier)
    } else {
        CompactHoverCard(state, progress, hoverSource, playback, callbacks, modifier)
    }
}

@Composable
private fun rememberPreviewHover(onHoverChange: ((Boolean) -> Unit)?): MutableInteractionSource {
    val source = remember { MutableInteractionSource() }
    LaunchedEffect(source, onHoverChange) {
        if (onHoverChange == null) return@LaunchedEffect
        source.interactions.collect { interaction ->
            if (interaction is HoverInteraction.Enter) onHoverChange(true)
            if (interaction is HoverInteraction.Exit) onHoverChange(false)
        }
    }
    return source
}

@Composable
private fun rememberEnterProgress(key: String, reducedMotion: Boolean): Float {
    val anim = remember(key, reducedMotion) { Animatable(if (reducedMotion) 1f else 0f) }
    LaunchedEffect(anim, reducedMotion) {
        if (!reducedMotion) anim.animateTo(1f, LsMotion.tween(LsDurations.MED, LsEasing.Out))
    }
    return anim.value
}

@Composable
private fun CinemaPeekBanner(
    state: CardPreviewState.Visible,
    stageHeight: Dp,
    progress: Float,
    hoverSource: MutableInteractionSource,
    playback: PreviewPlaybackState,
    callbacks: PreviewCallbacks,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val settle = rememberSettleScale(state.title.id, perf.lite || perf.reducedMotion)
    val covered = if (metrics.hasTopNav) metrics.topbarHeight else 0.dp
    val visibleHeight = stageHeight - covered
    val showOverview = visibleHeight >= ShortStageHeight
    val logoMaxHeight = (visibleHeight * 0.24f).coerceIn(56.dp, 128.dp)
    val bottomPadding = (visibleHeight * 0.10f).coerceIn(18.dp, 48.dp)
    val verticalGap = (visibleHeight * 0.022f).coerceIn(8.dp, 14.dp)
    val overviewMaxLines = if (visibleHeight >= 480.dp) 3 else 2
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(stageHeight)
            .hoverable(hoverSource)
            .graphicsLayer {
                alpha = progress
                translationY = (1f - progress) * (-14.dp).toPx()
            }
            .background(colors.bg.copy(alpha = 0.96f)),
    ) {
        val bodyMaxWidth = (maxWidth * 0.56f).coerceIn(360.dp, 760.dp).coerceAtMost(maxWidth)
        val logoMaxWidth = (maxWidth * 0.40f).coerceIn(240.dp, 520.dp).coerceAtMost(bodyMaxWidth)
        val bodyLayout = PreviewBodyLayout(showOverview, visibleHeight >= ShortScoreHeight, overviewMaxLines, logoMaxHeight, logoMaxWidth, verticalGap, largeTitle = true)
        PreviewBackdrop(state, Modifier.matchParentSize().graphicsLayer { scaleX = settle; scaleY = settle })
        PreviewTrailerLayer(state, playback.muted, callbacks.onTrailerFailed, Modifier.matchParentSize())
        CinemaPeekShade(Modifier.matchParentSize())
        // Télécommande : quitter la carte suffit à fermer l'aperçu.
        if (!metrics.isTv) LsRoundButton(
            icon = LsIcons.Close,
            onClick = callbacks.onDismiss,
            contentDescription = Strings.current.close,
            size = 36.dp,
            modifier = Modifier.align(Alignment.TopEnd).padding(top = covered + 16.dp, end = metrics.gutter),
        )
        PreviewBody(
            state = state,
            layout = bodyLayout,
            playback = playback,
            callbacks = callbacks,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .widthIn(max = bodyMaxWidth)
                .padding(start = metrics.gutter, end = 24.dp, bottom = bottomPadding),
        )
    }
}

@Composable
private fun rememberSettleScale(key: String, disabled: Boolean): Float {
    val settle = remember(key, disabled) { Animatable(if (disabled) 1f else 1.04f) }
    LaunchedEffect(settle, disabled) {
        if (!disabled) settle.animateTo(1f, LsMotion.tween(LsDurations.PEEK_SETTLE, LsEasing.Out))
    }
    return settle.value
}

@Composable
private fun CompactHoverCard(
    state: CardPreviewState.Visible,
    progress: Float,
    hoverSource: MutableInteractionSource,
    playback: PreviewPlaybackState,
    callbacks: PreviewCallbacks,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val perf = LocalLsPerf.current
    val shape = RoundedCornerShape(14.dp)
    val elevation = if (perf.lite) 0.dp else 24.dp
    val bodyLayout = PreviewBodyLayout(showOverview = true, showScore = true, overviewMaxLines = 2, logoMaxHeight = 40.dp, logoMaxWidth = 360.dp, spacing = 10.dp, largeTitle = false)
    Column(
        modifier
            .widthIn(min = 360.dp, max = 420.dp)
            .fillMaxWidth()
            .hoverable(hoverSource)
            .graphicsLayer {
                alpha = progress
                val s = 0.92f + 0.08f * progress
                scaleX = s
                scaleY = s
            }
            .shadow(elevation, shape, ambientColor = colors.shade, spotColor = colors.shade)
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.ink.copy(alpha = 0.12f), shape),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(colors.shade)) {
            PreviewBackdrop(state, Modifier.matchParentSize())
            PreviewTrailerLayer(state, playback.muted, callbacks.onTrailerFailed, Modifier.matchParentSize())
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.68f to Color.Transparent, 1f to colors.surface)))
            LsRoundButton(
                icon = LsIcons.Close,
                onClick = callbacks.onDismiss,
                contentDescription = Strings.current.close,
                size = 32.dp,
                modifier = Modifier.align(Alignment.TopEnd).padding(10.dp),
            )
        }
        PreviewBody(
            state = state,
            layout = bodyLayout,
            playback = playback,
            callbacks = callbacks,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
        )
    }
}

@Composable
private fun PreviewBackdrop(state: CardPreviewState.Visible, modifier: Modifier) {
    LsImage(CardPreviewLayout.backdropUrlFor(state), state.title.title, modifier, contentScale = ContentScale.Crop, alignment = PreviewMediaAlignment)
}

@Composable
private fun PreviewTrailerLayer(
    state: CardPreviewState.Visible,
    muted: Boolean,
    onFailed: () -> Unit,
    modifier: Modifier,
) {
    val key = state.trailerKey
    if (state.trailerActive && key != null) {
        TrailerPreview(
            youtubeKey = key,
            muted = muted,
            startSec = CardPreviewTimings.CLIP_START_SEC,
            modifier = modifier,
            onFailed = onFailed,
        )
    }
}

@Composable
private fun CinemaPeekShade(modifier: Modifier) {
    val bg = Ls.colors.bg
    Box(modifier.background(Brush.horizontalGradient(0f to bg.copy(alpha = 0.96f), 0.34f to bg.copy(alpha = 0.78f), 0.65f to bg.copy(alpha = 0f))))
    Box(modifier.background(Brush.verticalGradient(0.76f to bg.copy(alpha = 0f), 0.90f to bg.copy(alpha = 0.72f), 1f to bg)))
}
