package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TrailerVideo
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.isBack
import app.laststream.ui.screens.player.LocalPlayerEngineFactory

/**
 * Lecteur de bande-annonce intégré sur [DetailScreen] : lit la bande-annonce TMDB choisie dans [VideoSurface] avec
 * coupure et libération immédiates du moteur à la fermeture ou à la navigation, sélection entre plusieurs bandes-annonces
 * et repli propre vers l'ouverture externe si la source ne peut pas être lue.
 */
@Composable
fun TrailerPlayerOverlay(
    title: String,
    trailers: List<TrailerVideo>,
    selected: TrailerVideo,
    onSelect: (TrailerVideo) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var muted by remember { mutableStateOf(false) }
    var failed by remember(selected.key) { mutableStateOf(false) }
    val closeFocus = remember { FocusRequester() }
    val engine = rememberTrailerEngine(selected.key, muted, onError = { failed = true }, onEnded = onClose)
    LaunchedEffect(Unit) { runCatching { closeFocus.requestFocus() } }

    Box(
        modifier
            .fillMaxSize()
            .background(Ls.colors.bg.copy(alpha = 0.96f))
            .onPreviewKeyEvent { e ->
                if (e.isBack() && e.type == KeyEventType.KeyUp) {
                    onClose()
                    true
                } else {
                    false
                }
            },
    ) {
        TrailerPlayerBody(engine, selected.key, failed, onClose, Modifier.fillMaxSize())
        TrailerTopBar(title, selected, muted, { muted = !muted }, onClose, closeFocus, Modifier.align(Alignment.TopCenter))
        if (trailers.size > 1) {
            TrailerPickerBar(trailers, selected, onSelect, Modifier.align(Alignment.BottomStart))
        }
    }
}

@Composable
private fun rememberTrailerEngine(
    youtubeKey: String,
    muted: Boolean,
    onError: () -> Unit,
    onEnded: () -> Unit,
): PlayerEngine {
    val factory = LocalPlayerEngineFactory.current
    val perf = LocalLsPerf.current
    val engine = remember(youtubeKey) { factory() }
    LaunchedEffect(engine, youtubeKey) {
        engine.setMuted(muted)
        engine.load(TrailerSelector.watchUrl(youtubeKey), LoadOptions(lowEnd = perf.lite))
    }
    LaunchedEffect(engine, muted) { engine.setMuted(muted) }
    LaunchedEffect(engine) {
        engine.events.collect { event ->
            if (event is PlayerEvent.Error) onError()
            if (event is PlayerEvent.Ended) onEnded()
        }
    }
    DisposableEffect(engine) {
        onDispose {
            engine.stop()
            engine.release()
        }
    }
    return engine
}

@Composable
private fun TrailerPlayerBody(
    engine: PlayerEngine,
    youtubeKey: String,
    failed: Boolean,
    onClose: () -> Unit,
    modifier: Modifier,
) {
    val state by engine.state.collectAsState()
    Box(modifier) {
        if (failed) {
            TrailerErrorFallback(youtubeKey, onClose, Modifier.align(Alignment.Center))
        } else {
            VideoSurface(engine, Modifier.fillMaxSize())
            if (!state.started) {
                LsText(
                    tx("Chargement de la bande-annonce…", "Loading trailer…"),
                    Modifier.align(Alignment.Center),
                    style = Ls.type.meta,
                    color = Ls.colors.muted,
                )
            }
        }
    }
}

@Composable
private fun TrailerTopBar(
    title: String,
    selected: TrailerVideo,
    muted: Boolean,
    onToggleMute: () -> Unit,
    onClose: () -> Unit,
    closeFocus: FocusRequester,
    modifier: Modifier,
) {
    val s = Strings.current
    val uri = LocalUriHandler.current
    val subtitle = selected.name.ifBlank { s.trailer }
    Row(
        modifier.fillMaxWidth().padding(horizontal = Ls.metrics.gutter, vertical = 20.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(title, style = Ls.type.rowTitle, color = Ls.colors.text, maxLines = 1)
            LsText(subtitle, style = Ls.type.cardMeta, color = Ls.colors.muted, maxLines = 1)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton(
                if (muted) tx("Son coupé", "Muted") else tx("Son activé", "Sound on"),
                onToggleMute,
                kind = LsButtonKind.Ghost,
                size = LsButtonSize.Compact,
            )
            LsButton(
                "YouTube",
                { runCatching { uri.openUri(TrailerSelector.watchUrl(selected.key)) } },
                kind = LsButtonKind.Ghost,
                size = LsButtonSize.Compact,
            )
            LsRoundButton(LsIcons.Close, onClose, s.close, size = 44.dp, focusRequester = closeFocus)
        }
    }
}

@Composable
private fun TrailerPickerBar(
    trailers: List<TrailerVideo>,
    selected: TrailerVideo,
    onSelect: (TrailerVideo) -> Unit,
    modifier: Modifier,
) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = Ls.metrics.gutter, vertical = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        trailers.take(5).forEachIndexed { index, video ->
            val label = video.name.ifBlank { "${video.type} ${index + 1}" }
            LsChip(label, video.key == selected.key, { onSelect(video) })
        }
    }
}

@Composable
private fun TrailerErrorFallback(youtubeKey: String, onClose: () -> Unit, modifier: Modifier) {
    val uri = LocalUriHandler.current
    Column(modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsText(
            tx("Lecture intégrée indisponible pour cette bande-annonce.", "In-app playback is unavailable for this trailer."),
            style = Ls.type.meta,
            color = Ls.colors.muted,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(tx("Ouvrir sur YouTube", "Open on YouTube"), { runCatching { uri.openUri(TrailerSelector.watchUrl(youtubeKey)) } })
            LsButton(Strings.current.close, onClose, kind = LsButtonKind.Ghost)
        }
    }
}
