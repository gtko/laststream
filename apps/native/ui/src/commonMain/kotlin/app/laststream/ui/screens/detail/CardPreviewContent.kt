package app.laststream.ui.screens.detail

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsHoverTooltip
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsScore
import app.laststream.ui.design.LsText
import app.laststream.ui.design.TitleLogo
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.ringAlpha
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlinx.coroutines.launch

@Composable
internal fun PreviewBody(
    state: CardPreviewState.Visible,
    layout: PreviewBodyLayout,
    playback: PreviewPlaybackState,
    callbacks: PreviewCallbacks,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val meta = previewMetaLine(state)
    val overview = state.detail?.summary?.overview?.takeIf { it.isNotBlank() } ?: state.title.overview
    val rating = state.title.rating?.takeIf { it > 0.0 }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(layout.spacing)) {
        PreviewTitle(state, layout.logoMaxHeight, layout.logoMaxWidth, layout.largeTitle)
        PreviewScoreAndMeta(rating.takeIf { layout.showScore }, meta, layout.largeTitle)
        if (layout.showOverview && !overview.isNullOrBlank()) {
            LsText(overview, style = Ls.type.bodySmall, color = colors.soft, maxLines = layout.overviewMaxLines)
        }
        PreviewActions(state, playback, callbacks)
    }
}

@Composable
private fun PreviewTitle(state: CardPreviewState.Visible, logoMaxHeight: Dp, logoMaxWidth: Dp, largeTitle: Boolean) {
    val logoUrl = CardPreviewLayout.logoUrlFor(state)
    if (logoUrl != null) {
        TitleLogo(logoUrl, state.title.title, maxHeight = logoMaxHeight, maxWidth = logoMaxWidth, alignment = Alignment.CenterStart)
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
    playback: PreviewPlaybackState,
    callbacks: PreviewCallbacks,
) {
    val s = Strings.current
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val myList by graph.library.myList.collectAsState()
    val inList = myList.any { it.id == state.title.id && it.type == state.title.type }
    // Télécommande : OK sur la carte ouvre la fiche, où sont tous ces boutons.
    if (LocalLsMetrics.current.isTv) return
    Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        PreviewPlayButton(s.play) { callbacks.onOpen(state.title) }
        LsRoundButton(
            icon = if (inList) LsIcons.Check else LsIcons.Plus,
            onClick = { scope.launch { runCatching { graph.library.setInMyList(state.title, !inList) } } },
            contentDescription = if (inList) s.inMyList else s.addToMyList,
            size = 44.dp,
            selected = inList,
        )
        state.trailerKey?.let { key ->
            PreviewSoundOrTrailerButton(key, playback, callbacks)
        }
        LsRoundButton(LsIcons.Chev, { callbacks.onOpen(state.title) }, s.moreInfo, size = 44.dp)
    }
}

@Composable
private fun PreviewSoundOrTrailerButton(
    trailerKey: String,
    playback: PreviewPlaybackState,
    callbacks: PreviewCallbacks,
) {
    if (playback.inlineActive) {
        val label = if (playback.muted) tx("Activer le son", "Unmute trailer") else tx("Couper le son", "Mute trailer")
        LsRoundButton(
            icon = if (playback.muted) LsIcons.Mute else LsIcons.Sound,
            onClick = callbacks.onToggleMute,
            contentDescription = label,
            size = 44.dp,
            selected = !playback.muted,
        )
    } else {
        LsRoundButton(
            icon = LsIcons.Sound,
            onClick = { callbacks.onPlayTrailer(trailerKey) },
            contentDescription = Strings.current.trailer,
            size = 44.dp,
        )
    }
}

@Composable
private fun PreviewPlayButton(label: String, onClick: () -> Unit) {
    val colors = Ls.colors
    val perf = LocalLsPerf.current
    val metrics = LocalLsMetrics.current
    val i = rememberLsInteraction()
    val hover = i.state.hoverVisible
    val bg by animateColorAsState(
        if (hover) colors.textHi else colors.text,
        LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "previewPlayBg",
    )
    val scale by animateFloatAsState(
        if (hover) 1.06f else if (i.state.ringVisible) metrics.pillGrow else 1f,
        LsMotion.tween(LsDurations.BUTTON_LIFT, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "previewPlayScale",
    )
    val ring = ringAlpha(i.state.ringVisible)
    Box(
        Modifier
            .size(44.dp)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(LsRings.control(), 22.dp) { ring.value }
            .clip(CircleShape)
            .background(bg)
            .border(1.5.dp, colors.text, CircleShape)
            .lsClickable(i, onClick, label = label),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(LsIcons.Play, tint = colors.bg, size = 20.dp, contentDescription = label)
        LsHoverTooltip(hover, label)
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
    onFailed: (() -> Unit)? = null,
) {
    if (!TrailerSelector.isValidYoutubeKey(youtubeKey)) return
    val factory = LocalPlayerEngineFactory.current
    val graph = LocalAppGraph.current
    val perf = LocalLsPerf.current
    val engine = remember(youtubeKey) { factory() }
    val state by engine.state.collectAsState()
    var failed by remember(youtubeKey) { mutableStateOf(false) }
    val latestOnFailed by rememberUpdatedState(onFailed)
    LaunchedEffect(engine, youtubeKey, startSec) {
        engine.setMuted(muted)
        val stream = graph.trailers.resolve(youtubeKey, lowEnd = perf.lite)
        if (stream == null) {
            failed = true
            latestOnFailed?.invoke()
        } else {
            val effectiveStart = CardPreviewLayout.clipStartFor(startSec, stream.durationSec)
            val opts = LoadOptions(
                startSec = effectiveStart,
                headers = stream.headers,
                audioUrl = stream.audioUrl,
                lowEnd = perf.lite,
            )
            engine.load(stream.videoUrl, opts)
        }
    }
    LaunchedEffect(engine, muted) { engine.setMuted(muted) }
    LaunchedEffect(engine) {
        engine.events.collect { event ->
            if (event is PlayerEvent.Error || event is PlayerEvent.Ended) {
                failed = true
                latestOnFailed?.invoke()
            }
        }
    }
    DisposableEffect(engine) {
        onDispose { engine.stop(); engine.release() }
    }
    val alpha by animateFloatAsState(
        targetValue = if (state.started && !failed) 1f else 0f,
        animationSpec = LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "trailerPreviewAlpha",
    )
    if (!failed) VideoSurface(engine, modifier.graphicsLayer { this.alpha = alpha })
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
