package app.laststream.ui.screens.detail

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory

/**
 * Aperçu enrichi d'une carte (focus prolongé TV / survol prolongé Desktop, inspiré de `tvPeek.ts`) :
 * fond du titre, extrait bande-annonce muet optionnel, métadonnées, synopsis court et actions directes.
 */
@Composable
fun CardPreview(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    onHoverChange: ((Boolean) -> Unit)? = null,
) {
    val colors = Ls.colors
    val perf = LocalLsPerf.current
    val shape = RoundedCornerShape(18.dp)
    val hoverSource = remember { MutableInteractionSource() }
    LaunchedEffect(hoverSource, onHoverChange) {
        if (onHoverChange == null) return@LaunchedEffect
        hoverSource.interactions.collect { interaction ->
            when (interaction) {
                is HoverInteraction.Enter -> onHoverChange(true)
                is HoverInteraction.Exit -> onHoverChange(false)
            }
        }
    }
    val enterAlpha by animateFloatAsState(
        targetValue = 1f,
        animationSpec = LsMotion.tween(LsDurations.MED, LsEasing.Out, reduced = perf.reducedMotion),
        label = "cardPreviewAlpha",
    )
    Box(
        modifier
            .widthIn(max = 680.dp)
            .fillMaxWidth()
            .heightIn(min = 240.dp, max = 320.dp)
            .hoverable(hoverSource)
            .graphicsLayer { alpha = enterAlpha }
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.line2, shape),
    ) {
        PreviewBackdrop(state)
        if (state.trailerActive && state.trailerKey != null && !perf.lite) {
            TrailerPreview(
                youtubeKey = state.trailerKey,
                muted = true,
                startSec = CardPreviewTimings.CLIP_START_SEC,
                modifier = Modifier.matchParentSize(),
            )
        }
        PreviewScrim(Modifier.matchParentSize())
        PreviewBody(state, onOpen, onPlayTrailer, onDismiss, Modifier.align(Alignment.BottomStart).fillMaxWidth())
    }
}

@Composable
private fun PreviewBackdrop(state: CardPreviewState.Visible) {
    val image = state.title.backdropUrl ?: state.title.posterUrl
    LsImage(image, state.title.title, Modifier.fillMaxSize())
}

@Composable
private fun PreviewScrim(modifier: Modifier) {
    val bg = Ls.colors.bg
    Box(
        modifier.background(
            Brush.verticalGradient(
                0f to bg.copy(alpha = 0.25f),
                0.45f to bg.copy(alpha = 0.65f),
                1f to bg.copy(alpha = 0.96f),
            ),
        ),
    )
}

@Composable
private fun PreviewBody(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier,
) {
    val colors = Ls.colors
    val s = Strings.current
    val title = state.title
    val meta = previewMetaLine(state)
    val overview = state.detail?.summary?.overview?.takeIf { it.isNotBlank() } ?: title.overview
    Column(modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(title.title, Modifier.weight(1f), style = Ls.type.rowTitle, color = colors.text, maxLines = 1)
            LsRoundButton(LsIcons.Close, onDismiss, s.close, size = 36.dp)
        }
        if (meta.isNotEmpty()) {
            LsText(meta, style = Ls.type.cardMeta, color = colors.muted, maxLines = 1)
        }
        if (!overview.isNullOrBlank()) {
            LsText(overview, style = Ls.type.bodySmall, color = colors.soft, maxLines = 3)
        }
        PreviewActions(state, onOpen, onPlayTrailer)
    }
}

@Composable
private fun PreviewActions(
    state: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (String) -> Unit,
) {
    val s = Strings.current
    Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        LsButton(s.moreInfo, { onOpen(state.title) }, icon = LsIcons.Info, size = LsButtonSize.Compact)
        state.trailerKey?.let { key ->
            LsButton(s.trailer, { onPlayTrailer(key) }, kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = LsButtonSize.Compact)
        }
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
            engine.load(
                stream.videoUrl,
                LoadOptions(
                    startSec = startSec,
                    headers = stream.headers,
                    audioUrl = if (muted) null else stream.audioUrl,
                    lowEnd = perf.lite,
                ),
            )
        }
    }
    LaunchedEffect(engine) {
        engine.events.collect { event ->
            if (event is PlayerEvent.Error) failed = true
        }
    }
    DisposableEffect(engine) {
        onDispose {
            engine.stop()
            engine.release()
        }
    }
    val alpha by animateFloatAsState(
        targetValue = if (state.started && !failed) 1f else 0f,
        animationSpec = LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "trailerPreviewAlpha",
    )
    if (alpha > 0f) {
        VideoSurface(engine, modifier.graphicsLayer { this.alpha = alpha })
    }
}

internal fun previewMetaLine(state: CardPreviewState.Visible): String {
    val t = state.title
    val french = Strings.current.code != "en"
    val kind = if (t.type == MediaType.Series) {
        if (french) "Série" else "Series"
    } else {
        if (french) "Film" else "Movie"
    }
    val rating = t.rating?.takeIf { it > 0 }?.let { "★ ${DetailModel.scoreText(it, french)}" }
    val runtime = state.detail?.runtimeMin?.takeIf { it > 0 }?.let { EndTime.formatMinutes(it, french) }
    val genres = state.detail?.genres?.take(2)?.joinToString(" · ")?.ifEmpty { null }
    return listOfNotNull(t.year?.toString(), kind, runtime, rating, genres).joinToString(" · ")
}
