package app.laststream.ui.screens.home

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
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

/** Paramètres de décision de lecture automatique dans le Hero. */
data class HeroAutoplayContext(
    val trailerKey: String?,
    val reducedMotion: Boolean = false,
    val liteMode: Boolean = false,
    val heroAutoplayPref: String = "",
    val ambientOn: Boolean = true,
    val kidProfile: Boolean = false,
    val heroInView: Boolean = true,
    val overlayOpen: Boolean = false,
)

/**
 * Politique pure de lecture automatique de la bande-annonce dans le Hero (parité `apps/web/src/ui/heroVideo.ts`) :
 * respecte `reducedMotion`, le mode économie (`liteMode`), la préférence `heroAutoplay` / `ambient`, le profil enfant
 * et la visibilité du Hero à l'écran.
 */
object HeroVideoPolicy {
    const val IDLE_DELAY_MS = 1_200L

    fun isEnabledByPrefs(
        heroAutoplayPref: String,
        ambientOn: Boolean,
        kidProfile: Boolean,
    ): Boolean = when (heroAutoplayPref.trim()) {
        "0", "off", "false" -> false
        "1", "on", "true" -> true
        else -> !kidProfile && ambientOn
    }

    fun shouldAutoplay(ctx: HeroAutoplayContext): Boolean {
        if (ctx.trailerKey.isNullOrBlank()) return false
        if (ctx.reducedMotion || ctx.liteMode || !ctx.heroInView || ctx.overlayOpen) return false
        return isEnabledByPrefs(ctx.heroAutoplayPref, ctx.ambientOn, ctx.kidProfile)
    }

    fun shouldPause(heroInView: Boolean, overlayOpen: Boolean): Boolean =
        !heroInView || overlayOpen
}

/**
 * Lecteur vidéo d'arrière-plan du Hero : résout la bande-annonce via [app.laststream.core.repo.TrailerStreamResolver],
 * démarre en sourdine, se met automatiquement en pause dès que l'utilisateur quitte le Hero ou ouvre une modale,
 * et libère le moteur à la sortie.
 */
@Composable
fun HeroBackgroundVideo(
    trailerKey: String?,
    enabled: Boolean,
    heroInView: Boolean,
    overlayOpen: Boolean,
    muted: Boolean,
    onActiveChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    idleDelayMs: Long = HeroVideoPolicy.IDLE_DELAY_MS,
    fallbackKeys: List<String> = emptyList(),
) {
    val graph = LocalAppGraph.current
    val factory = LocalPlayerEngineFactory.current
    val perf = LocalLsPerf.current
    val candidates = remember(trailerKey, fallbackKeys) {
        (listOfNotNull(trailerKey?.takeIf { it.isNotBlank() }) + fallbackKeys.filter { it.isNotBlank() }).distinct()
    }
    var candidateIdx by remember(candidates, enabled) { mutableIntStateOf(0) }
    var engine by remember(candidates, enabled) { mutableStateOf<PlayerEngine?>(null) }
    var failed by remember(candidates, enabled) { mutableStateOf(false) }

    fun tryNextOrFail() {
        val next = candidateIdx + 1
        if (next < candidates.size) {
            engine = null
            candidateIdx = next
        } else {
            failed = true
            onActiveChange(false)
        }
    }

    LaunchedEffect(candidates, enabled, candidateIdx) {
        onActiveChange(false)
        if (!enabled || failed || candidateIdx >= candidates.size) return@LaunchedEffect
        if (candidateIdx == 0 && idleDelayMs > 0L) delay(idleDelayMs)
        val stream = runCatching { graph.trailers.resolve(candidates[candidateIdx], lowEnd = perf.lite) }.getOrNull()
        if (stream == null) {
            tryNextOrFail()
            return@LaunchedEffect
        }
        val created = factory()
        created.setMuted(muted)
        created.load(
            stream.videoUrl,
            LoadOptions(
                headers = stream.headers,
                audioUrl = stream.audioUrl,
                lowEnd = perf.lite,
            ),
        )
        engine = created
    }

    DisposableEffect(engine) {
        val current = engine
        onDispose {
            onActiveChange(false)
            current?.stop()
            current?.release()
        }
    }

    val activeEngine = engine ?: return
    if (failed) return
    HeroVideoSurface(
        engine = activeEngine,
        muted = muted,
        paused = HeroVideoPolicy.shouldPause(heroInView, overlayOpen),
        onActiveChange = onActiveChange,
        onError = ::tryNextOrFail,
        onEnded = { failed = true; onActiveChange(false) },
        modifier = modifier,
    )
}

@Composable
private fun HeroVideoSurface(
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
        label = "heroVideoAlpha",
    )
    Box(modifier.fillMaxSize().graphicsLayer { this.alpha = alpha }) {
        VideoSurface(engine, Modifier.fillMaxSize())
    }
}

/** Bouton Muet / Son du Hero affiché quand une bande-annonce tourne en arrière-plan. */
@Composable
fun HeroSoundButton(
    muted: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val en = Strings.current.code == "en"
    val label = if (muted) {
        if (en) "Unmute trailer" else "Activer le son"
    } else {
        if (en) "Mute trailer" else "Couper le son"
    }
    LsRoundButton(
        icon = if (muted) LsIcons.Mute else LsIcons.Sound,
        onClick = onToggle,
        contentDescription = label,
        modifier = modifier,
        size = 44.dp,
    )
}
