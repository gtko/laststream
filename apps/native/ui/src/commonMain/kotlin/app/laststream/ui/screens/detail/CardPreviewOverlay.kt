package app.laststream.ui.screens.detail

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsScore
import app.laststream.ui.design.LsText
import app.laststream.ui.design.TitleLogo
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory

private val PreviewMediaAlignment = BiasAlignment(0f, -0.5f)
private val ShortStageHeight = 320.dp

/**
 * Aperçu enrichi d'une carte (parité Tauri `tvPeek.css` / `styles.css`) :
 * - Bureau large et TV (`hasRail`) : bandeau cinématique plein cadre en haut de fenêtre (`#tv-peek`) ;
 * - Tablette sans rail : carte flottante `.hc` à vignette 16:9 non écrasée + corps dessous.
 */
@Composable
fun CardPreview(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    stageHeight: Dp = 360.dp,
    onHoverChange: ((Boolean) -> Unit)? = null,
) {
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val hoverSource = rememberPreviewHover(onHoverChange)
    val progress = rememberEnterProgress(state.title.id, perf.reducedMotion)
    if (metrics.hasRail) {
        CinemaPeekBanner(state, progress, stageHeight, hoverSource, onOpen, onPlayTrailer, onDismiss, modifier)
    } else {
        CompactHoverCard(state, progress, hoverSource, onOpen, onPlayTrailer, onDismiss, modifier)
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
    progress: Float,
    stageHeight: Dp,
    hoverSource: MutableInteractionSource,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier,
) {
    val colors = Ls.colors
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val settle = rememberSettleScale(state.title.id, perf.lite || perf.reducedMotion)
    Box(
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
        PreviewBackdrop(state, Modifier.matchParentSize().graphicsLayer { scaleX = settle; scaleY = settle })
        PreviewTrailerLayer(state, Modifier.matchParentSize())
        CinemaPeekShade(Modifier.matchParentSize())
        LsRoundButton(
            icon = LsIcons.Close,
            onClick = onDismiss,
            contentDescription = Strings.current.close,
            size = 36.dp,
            modifier = Modifier.align(Alignment.TopEnd).padding(top = 16.dp, end = metrics.gutter),
        )
        PreviewBody(
            state = state,
            onOpen = onOpen,
            onPlayTrailer = onPlayTrailer,
            showOverview = stageHeight >= ShortStageHeight,
            logoMaxHeight = if (stageHeight >= ShortStageHeight) 84.dp else 60.dp,
            largeTitle = true,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .widthIn(max = 680.dp)
                .padding(start = metrics.gutter, end = 24.dp, bottom = 28.dp),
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
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier,
) {
    val colors = Ls.colors
    val perf = LocalLsPerf.current
    val shape = RoundedCornerShape(14.dp)
    val elevation = if (perf.lite) 0.dp else 24.dp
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
            PreviewTrailerLayer(state, Modifier.matchParentSize())
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.68f to Color.Transparent, 1f to colors.surface)))
            LsRoundButton(
                icon = LsIcons.Close,
                onClick = onDismiss,
                contentDescription = Strings.current.close,
                size = 32.dp,
                modifier = Modifier.align(Alignment.TopEnd).padding(10.dp),
            )
        }
        PreviewBody(
            state = state,
            onOpen = onOpen,
            onPlayTrailer = onPlayTrailer,
            showOverview = true,
            logoMaxHeight = 40.dp,
            largeTitle = false,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
        )
    }
}

@Composable
private fun PreviewBackdrop(state: CardPreviewState.Visible, modifier: Modifier) {
    LsImage(CardPreviewLayout.backdropUrlFor(state), state.title.title, modifier, contentScale = ContentScale.Crop, alignment = PreviewMediaAlignment)
}

@Composable
private fun PreviewTrailerLayer(state: CardPreviewState.Visible, modifier: Modifier) {
    val key = state.trailerKey
    if (state.trailerActive && key != null) {
        TrailerPreview(key, muted = true, startSec = CardPreviewTimings.CLIP_START_SEC, modifier = modifier)
    }
}

@Composable
private fun CinemaPeekShade(modifier: Modifier) {
    val bg = Ls.colors.bg
    Box(modifier.background(Brush.horizontalGradient(0f to bg.copy(alpha = 0.96f), 0.34f to bg.copy(alpha = 0.78f), 0.65f to bg.copy(alpha = 0f))))
    Box(modifier.background(Brush.verticalGradient(0.76f to bg.copy(alpha = 0f), 0.90f to bg.copy(alpha = 0.72f), 1f to bg)))
}

@Composable
private fun PreviewBody(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    showOverview: Boolean,
    logoMaxHeight: Dp,
    largeTitle: Boolean,
    modifier: Modifier,
) {
    val colors = Ls.colors
    val meta = previewMetaLine(state)
    val overview = state.detail?.summary?.overview?.takeIf { it.isNotBlank() } ?: state.title.overview
    val rating = state.title.rating?.takeIf { it > 0.0 }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PreviewTitle(state, logoMaxHeight, largeTitle)
        PreviewScoreAndMeta(rating, meta, largeTitle)
        if (showOverview && !overview.isNullOrBlank()) {
            LsText(overview, style = Ls.type.bodySmall, color = colors.soft, maxLines = 2)
        }
        PreviewActions(state, onOpen, onPlayTrailer)
    }
}

@Composable
private fun PreviewTitle(state: CardPreviewState.Visible, logoMaxHeight: Dp, largeTitle: Boolean) {
    val logoUrl = CardPreviewLayout.logoUrlFor(state)
    if (logoUrl != null) {
        TitleLogo(logoUrl, state.title.title, maxHeight = logoMaxHeight, maxWidth = 360.dp, alignment = Alignment.CenterStart)
    } else {
        val style = if (largeTitle) Ls.type.pageTitle else Ls.type.rowTitle
        LsText(state.title.title, style = style, color = Ls.colors.textHi, maxLines = 1)
    }
}

@Composable
private fun PreviewScoreAndMeta(rating: Double?, meta: String, boldMeta: Boolean) {
    val french = Strings.current.code != "en"
    if (rating != null) {
        val label = DetailModel.scoreLabel(rating, french).first
        LsScore(DetailModel.scoreText(rating, french), label = label, value = rating)
    }
    if (meta.isNotEmpty()) {
        val base = if (boldMeta) Ls.type.body15.copy(fontWeight = FontWeight.Bold) else Ls.type.cardMeta
        LsText(meta, style = base, color = if (boldMeta) Ls.colors.textHi else Ls.colors.muted, maxLines = 2)
    }
}

@Composable
private fun PreviewActions(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
) {
    val s = Strings.current
    Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        PreviewCircleAction(LsIcons.Play, s.play, primary = true) { onOpen(state.title) }
        state.trailerKey?.let { key ->
            PreviewCircleAction(LsIcons.Sound, s.trailer, primary = false) { onPlayTrailer(key) }
        }
        PreviewCircleAction(LsIcons.Chev, s.moreInfo, primary = false) { onOpen(state.title) }
    }
}

@Composable
private fun PreviewCircleAction(icon: ImageVector, label: String, primary: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val bg = if (primary) colors.text else colors.ink.copy(alpha = 0.08f)
    val fg = if (primary) colors.bg else colors.text
    val border = if (primary) colors.text else colors.ink.copy(alpha = 0.35f)
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(bg)
            .border(1.5.dp, border, CircleShape)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(icon, tint = fg, size = 20.dp, contentDescription = label)
    }
}

/**
 * Extrait vidéo de bande-annonce intégré (muet par défaut), résolu via `AppGraph.trailers`, arrêté et libéré
 * immédiatement dès que le composant quitte l'arbre (fermeture de l'aperçu ou changement de page).
 */
@Composable
fun TrailerPreview(
    youtubeKey: String,
    muted: Boolean = true,
    startSec: Double = 0.0,
    modifier: Modifier = Modifier,
) {
    if (!TrailerSelector.isValidYoutubeKey(youtubeKey)) return
    val factory = LocalPlayerEngineFactory.current
    val graph = LocalAppGraph.current
    val perf = LocalLsPerf.current
    val engine = remember(youtubeKey) { factory() }
    val state by engine.state.collectAsState()
    var failed by remember(youtubeKey) { mutableStateOf(false) }
    LaunchedEffect(engine, youtubeKey, muted, startSec) {
        engine.setMuted(muted)
        val stream = graph.trailers.resolve(youtubeKey, lowEnd = perf.lite)
        if (stream == null) {
            failed = true
        } else {
            val opts = LoadOptions(startSec = startSec, headers = stream.headers, audioUrl = if (muted) null else stream.audioUrl, lowEnd = perf.lite)
            engine.load(stream.videoUrl, opts)
        }
    }
    LaunchedEffect(engine) {
        engine.events.collect { event -> if (event is PlayerEvent.Error) failed = true }
    }
    DisposableEffect(engine) {
        onDispose { engine.stop(); engine.release() }
    }
    val alpha by animateFloatAsState(
        targetValue = if (state.started && !failed) 1f else 0f,
        animationSpec = LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "trailerPreviewAlpha",
    )
    if (alpha > 0f) VideoSurface(engine, modifier.graphicsLayer { this.alpha = alpha })
}

internal fun previewMetaLine(state: CardPreviewState.Visible): String {
    val t = state.title
    val french = Strings.current.code != "en"
    val kind = if (t.type == MediaType.Series) {
        if (french) "Série" else "Series"
    } else {
        if (french) "Film" else "Movie"
    }
    val runtime = state.detail?.runtimeMin?.takeIf { it > 0 }?.let { EndTime.formatMinutes(it, french) }
    val genres = state.detail?.genres?.take(3)?.joinToString(" · ")?.ifEmpty { null }
    return listOfNotNull(t.year?.toString(), kind, runtime, genres).joinToString(" · ")
}
