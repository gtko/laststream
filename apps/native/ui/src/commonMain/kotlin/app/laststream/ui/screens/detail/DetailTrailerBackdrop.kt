package app.laststream.ui.screens.detail

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.model.TrailerVideo
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlinx.coroutines.delay

/** Politique pure de lecture automatique de la bande-annonce en fond de fiche (`apps/web/src/ui/heroVideo.ts`). */
internal object DetailTrailerPolicy {
    const val IDLE_DELAY_MS = 1_200L

    fun isAutoplayEnabled(trailerAutoplayPref: String, ambientOn: Boolean): Boolean =
        when (trailerAutoplayPref.trim()) {
            "0", "off", "false" -> false
            "1", "on", "true" -> true
            else -> ambientOn
        }

    fun shouldAutoplay(
        trailers: List<TrailerVideo>,
        lite: Boolean,
        reducedMotion: Boolean,
        autoplayEnabled: Boolean,
    ): Boolean = trailers.isNotEmpty() && !lite && !reducedMotion && autoplayEnabled
}

/**
 * Bande-annonce d'arrière-plan du bandeau de fiche : résout la meilleure candidate (VF puis VOST) via
 * `AppGraph.trailers`, monte [VideoSurface] inconditionnellement dès que le moteur existe (évite le deadlock de
 * premier frame), puis fond l'opacité une fois démarré et bascule sur la candidate suivante en cas d'erreur.
 */
@Composable
internal fun DetailTrailerBackdrop(
    trailers: List<TrailerVideo>,
    enabled: Boolean,
    paused: Boolean,
    muted: Boolean,
    onActiveChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    idleDelayMs: Long = DetailTrailerPolicy.IDLE_DELAY_MS,
) {
    val graph = LocalAppGraph.current
    val factory = LocalPlayerEngineFactory.current
    val perf = LocalLsPerf.current
    val latestOnActive by rememberUpdatedState(onActiveChange)
    var candidateIndex by remember(trailers, enabled) { mutableIntStateOf(0) }
    var engine by remember(trailers, enabled) { mutableStateOf<PlayerEngine?>(null) }
    var failed by remember(trailers, enabled) { mutableStateOf(false) }

    fun advanceOrFail() {
        engine = null
        if (candidateIndex + 1 < trailers.size) candidateIndex++ else {
            failed = true
            latestOnActive(false)
        }
    }

    LaunchedEffect(trailers, enabled, candidateIndex) {
        if (!enabled || failed || candidateIndex >= trailers.size) {
            latestOnActive(false)
            return@LaunchedEffect
        }
        if (candidateIndex == 0 && idleDelayMs > 0L) delay(idleDelayMs)
        val stream = runCatching { graph.trailers.resolve(trailers[candidateIndex].key, lowEnd = perf.lite) }.getOrNull()
        if (stream == null) {
            advanceOrFail()
            return@LaunchedEffect
        }
        val created = factory()
        created.setMuted(muted)
        created.setPaused(paused)
        created.load(stream.videoUrl, LoadOptions(headers = stream.headers, audioUrl = stream.audioUrl, lowEnd = perf.lite))
        engine = created
    }

    DisposableEffect(engine) {
        val current = engine
        onDispose {
            latestOnActive(false)
            current?.stop()
            current?.release()
        }
    }

    val activeEngine = engine ?: return
    if (failed) return
    DetailTrailerSurface(
        engine = activeEngine,
        muted = muted,
        paused = paused,
        onActiveChange = latestOnActive,
        onError = ::advanceOrFail,
        onEnded = { failed = true; latestOnActive(false) },
        modifier = modifier,
    )
}

@Composable
private fun DetailTrailerSurface(
    engine: PlayerEngine,
    muted: Boolean,
    paused: Boolean,
    onActiveChange: (Boolean) -> Unit,
    onError: () -> Unit,
    onEnded: () -> Unit,
    modifier: Modifier,
) {
    val perf = LocalLsPerf.current
    LaunchedEffect(engine, muted) { engine.setMuted(muted) }
    LaunchedEffect(engine, paused) { engine.setPaused(paused) }
    LaunchedEffect(engine) {
        engine.events.collect { event ->
            when (event) {
                is PlayerEvent.Error -> onError()
                PlayerEvent.Ended -> onEnded()
                else -> Unit
            }
        }
    }
    val state by engine.state.collectAsState()
    LaunchedEffect(state.started) { onActiveChange(state.started) }
    val alpha by animateFloatAsState(
        targetValue = if (state.started) 1f else 0f,
        animationSpec = LsMotion.tween(LsDurations.MED, LsEasing.Standard, reduced = perf.reducedMotion),
        label = "detailTrailerAlpha",
    )
    // Surface montée sans condition sur alpha afin que libmpv reçoive le contexte avant le premier frame.
    VideoSurface(engine, modifier.graphicsLayer { this.alpha = alpha })
}

/** Bouton rond Muet / Son en bas à droite du bandeau quand la bande-annonce d'arrière-plan tourne. */
@Composable
internal fun DetailTrailerMuteButton(
    muted: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = if (muted) tx("Activer le son", "Unmute trailer") else tx("Couper le son", "Mute trailer")
    LsRoundButton(
        icon = if (muted) LsIcons.Mute else LsIcons.Sound,
        onClick = onToggle,
        contentDescription = label,
        modifier = modifier,
        size = 44.dp,
    )
}
