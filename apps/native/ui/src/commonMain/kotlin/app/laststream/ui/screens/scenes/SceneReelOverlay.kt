package app.laststream.ui.screens.scenes

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SceneDef
import app.laststream.core.model.TitleSummary
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.isBack
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val STILL_DURATION_MS = 12_000L
private const val PREFETCH_AHEAD = 2

/** État d'ouverture de l'enchaînement plein écran (façon stories, web `ui/sceneReel.ts`). */
data class SceneReelSession(
    val queue: List<SceneDef>,
    val initialIndex: Int,
    val label: String,
)

/**
 * Mode plein écran immersif d'enchaînement de scènes cultes (`ui/sceneReel.ts`) :
 * segments de progression en haut, extrait officiel `VideoSurface` ou photogramme Ken Burns,
 * réplique centrée, actions du film en bas à gauche et carte « Ensuite » en bas à droite.
 */
@Composable
fun SceneReelOverlay(
    session: SceneReelSession,
    watchLaterIds: Set<String>,
    onPlayFilmFromHere: (SceneDef) -> Unit,
    onToggleWatchLater: (TitleSummary) -> Unit,
    onOpenDialog: (SceneDef) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (session.queue.isEmpty()) return
    val perf = LocalLsPerf.current
    val size = session.queue.size
    var index by remember(session) { mutableIntStateOf(((session.initialIndex % size) + size) % size) }
    var paused by remember(session) { mutableStateOf(false) }
    var muted by remember(session) { mutableStateOf(false) }
    var videoPlaying by remember(index) { mutableStateOf(false) }
    var videoProgress by remember(index) { mutableStateOf(0f) }
    val closeFocus = remember { FocusRequester() }
    val safeIndex = index.coerceIn(0, size - 1)
    val current = session.queue[safeIndex]
    val nextScene = if (size >= 2) session.queue[(safeIndex + 1) % size] else null
    val media = rememberSceneMedia(current)
    val nextMedia = nextScene?.let { rememberSceneMedia(it) }
    val step: (Int) -> Unit = { delta ->
        index = ((safeIndex + delta) % size + size) % size
        paused = false
    }

    LaunchedEffect(Unit) { runCatching { closeFocus.requestFocus() } }
    ReelPrefetchEffect(session, safeIndex)
    val stillProgress = rememberReelStillProgress(safeIndex, paused || videoPlaying, size) { step(1) }

    ReelOverlaySurface(
        session = session,
        safeIndex = safeIndex,
        current = current,
        media = media,
        nextScene = nextScene,
        nextMedia = nextMedia,
        paused = paused,
        muted = muted,
        isLater = media?.film?.title?.id in watchLaterIds,
        activeProgress = if (videoPlaying) videoProgress else stillProgress,
        kenBurnsProgress = if (perf.reducedMotion) 0f else stillProgress,
        closeFocus = closeFocus,
        onVideoState = { playing, prog -> videoPlaying = playing; videoProgress = prog },
        onStep = step,
        onTogglePause = { paused = !paused },
        onToggleMute = { muted = !muted },
        onPlayFilmFromHere = { onPlayFilmFromHere(current) },
        onToggleWatchLater = { media?.film?.title?.let(onToggleWatchLater) },
        onOpenDialog = { onOpenDialog(current) },
        onClose = onClose,
        modifier = modifier,
    )
}

@Composable
private fun ReelOverlaySurface(
    session: SceneReelSession,
    safeIndex: Int,
    current: SceneDef,
    media: ResolvedSceneMedia?,
    nextScene: SceneDef?,
    nextMedia: ResolvedSceneMedia?,
    paused: Boolean,
    muted: Boolean,
    isLater: Boolean,
    activeProgress: Float,
    kenBurnsProgress: Float,
    closeFocus: FocusRequester,
    onVideoState: (Boolean, Float) -> Unit,
    onStep: (Int) -> Unit,
    onTogglePause: () -> Unit,
    onToggleMute: () -> Unit,
    onPlayFilmFromHere: () -> Unit,
    onToggleWatchLater: () -> Unit,
    onOpenDialog: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier,
) {
    val size = session.queue.size
    Box(
        modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPreviewKeyEvent { handleReelKey(it, onClose, onStep, onTogglePause, onToggleMute) },
    ) {
        ReelMediaStage(
            backdropUrl = media?.backdropUrl,
            clipKey = media?.officialClipKey,
            muted = muted,
            paused = paused,
            kenBurnsProgress = kenBurnsProgress,
            onVideoState = onVideoState,
            onVideoEnded = { if (!paused && size > 1) onStep(1) },
        )
        ReelScrim()
        ReelTopChrome(
            index = safeIndex,
            total = size,
            label = session.label,
            activeProgress = activeProgress,
            muted = muted,
            paused = paused,
            closeFocus = closeFocus,
            onToggleMute = onToggleMute,
            onTogglePause = onTogglePause,
            onClose = onClose,
            modifier = Modifier.align(Alignment.TopCenter),
        )
        if (size > 1) ReelSideArrows(onPrev = { onStep(-1) }, onNext = { onStep(1) })
        ReelCenterQuote(
            quote = sceneQuote(current, Strings.current.code),
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 72.dp),
        )
        ReelBottomBar(
            scene = current,
            media = media,
            nextScene = nextScene,
            nextMedia = nextMedia,
            isLater = isLater,
            canStep = size > 1,
            onPlayFilmFromHere = onPlayFilmFromHere,
            onToggleWatchLater = onToggleWatchLater,
            onOpenDialog = onOpenDialog,
            onPrev = { onStep(-1) },
            onNext = { onStep(1) },
            modifier = Modifier.align(Alignment.BottomCenter),
        )
    }
}

private fun handleReelKey(
    e: KeyEvent,
    onClose: () -> Unit,
    onStep: (Int) -> Unit,
    onTogglePause: () -> Unit,
    onToggleMute: () -> Unit,
): Boolean {
    if (e.type != KeyEventType.KeyUp) return false
    return when {
        e.isBack() -> { onClose(); true }
        e.key == Key.DirectionLeft -> { onStep(-1); true }
        e.key == Key.DirectionRight -> { onStep(1); true }
        e.key == Key.Spacebar || e.key == Key.Enter -> { onTogglePause(); true }
        e.key == Key.M -> { onToggleMute(); true }
        else -> false
    }
}

@Composable
private fun ReelPrefetchEffect(session: SceneReelSession, safeIndex: Int) {
    val graph = LocalAppGraph.current
    val size = session.queue.size
    LaunchedEffect(safeIndex, session) {
        for (offset in 1..minOf(PREFETCH_AHEAD, size - 1)) {
            val target = session.queue[(safeIndex + offset) % size]
            launch { SceneMediaCache.resolve(graph, target) }
        }
    }
}

@Composable
private fun rememberReelStillProgress(index: Int, paused: Boolean, size: Int, onAdvance: () -> Unit): Float {
    LaunchedEffect(index, paused, size) {
        if (paused || size <= 1) return@LaunchedEffect
        delay(STILL_DURATION_MS)
        onAdvance()
    }
    return if (paused) 0.5f else 1f
}

@Composable
private fun ReelScrim() {
    Box(
        Modifier.fillMaxSize().background(
            Brush.verticalGradient(
                0f to Color.Black.copy(alpha = 0.65f),
                0.22f to Color.Transparent,
                0.50f to Color.Transparent,
                1f to Color.Black.copy(alpha = 0.90f),
            ),
        ),
    )
}

@Composable
private fun ReelMediaStage(
    backdropUrl: String?,
    clipKey: String?,
    muted: Boolean,
    paused: Boolean,
    kenBurnsProgress: Float,
    onVideoState: (playing: Boolean, progress: Float) -> Unit,
    onVideoEnded: () -> Unit,
) {
    var clipFailed by remember(clipKey) { mutableStateOf(false) }
    val scale = 1f + (kenBurnsProgress.coerceIn(0f, 1f) * 0.08f)
    LsImage(
        url = backdropUrl,
        contentDescription = null,
        modifier = Modifier.fillMaxSize().graphicsLayer { scaleX = scale; scaleY = scale; alpha = 0.68f },
        contentScale = ContentScale.Crop,
    )
    if (clipKey != null && !clipFailed) {
        ReelClipPlayer(
            clipKey = clipKey,
            muted = muted,
            paused = paused,
            onFailed = { clipFailed = true },
            onVideoState = onVideoState,
            onVideoEnded = onVideoEnded,
        )
    }
}

@Composable
private fun ReelClipPlayer(
    clipKey: String,
    muted: Boolean,
    paused: Boolean,
    onFailed: () -> Unit,
    onVideoState: (playing: Boolean, progress: Float) -> Unit,
    onVideoEnded: () -> Unit,
) {
    val graph = LocalAppGraph.current
    val perf = LocalLsPerf.current
    val factory = LocalPlayerEngineFactory.current
    val engine = remember(clipKey) { factory() }
    val state by engine.state.collectAsState()

    LaunchedEffect(engine, clipKey) {
        engine.setMuted(muted)
        val stream = runCatching { graph.trailers.resolve(clipKey, lowEnd = perf.lite) }.getOrNull()
        if (stream == null) {
            onFailed()
        } else {
            engine.load(stream.videoUrl, LoadOptions(headers = stream.headers, audioUrl = stream.audioUrl, lowEnd = perf.lite))
        }
    }
    LaunchedEffect(engine, muted) { engine.setMuted(muted) }
    LaunchedEffect(engine, paused) { engine.setPaused(paused) }
    LaunchedEffect(engine) {
        engine.events.collect { ev ->
            if (ev is PlayerEvent.Error) onFailed()
            if (ev is PlayerEvent.Ended) onVideoEnded()
        }
    }
    LaunchedEffect(state.started, state.positionSec, state.durationSec) {
        val prog = if (state.durationSec > 0.0) (state.positionSec / state.durationSec).toFloat().coerceIn(0f, 1f) else 0f
        onVideoState(state.started, prog)
    }
    DisposableEffect(engine) {
        onDispose {
            onVideoState(false, 0f)
            engine.stop()
            engine.release()
        }
    }
    VideoSurface(engine, Modifier.fillMaxSize().graphicsLayer { alpha = if (state.started) 1f else 0f })
}
