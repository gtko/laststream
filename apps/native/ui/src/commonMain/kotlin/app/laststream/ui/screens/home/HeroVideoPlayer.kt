package app.laststream.ui.screens.home

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsIcons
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
) {
    val graph = LocalAppGraph.current
    val factory = LocalPlayerEngineFactory.current
    val perf = LocalLsPerf.current
    var engine by remember(trailerKey, enabled) { mutableStateOf<PlayerEngine?>(null) }
    var failed by remember(trailerKey, enabled) { mutableStateOf(false) }

    LaunchedEffect(trailerKey, enabled) {
        onActiveChange(false)
        if (!enabled || trailerKey.isNullOrBlank()) return@LaunchedEffect
        if (idleDelayMs > 0L) delay(idleDelayMs)
        val stream = runCatching { graph.trailers.resolve(trailerKey, lowEnd = perf.lite) }.getOrNull()
        if (stream == null) {
            failed = true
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

    val paused = HeroVideoPolicy.shouldPause(heroInView, overlayOpen)
    LaunchedEffect(activeEngine, muted) { activeEngine.setMuted(muted) }
    LaunchedEffect(activeEngine, paused) { activeEngine.setPaused(paused) }
    LaunchedEffect(activeEngine) {
        activeEngine.events.collect { event ->
            if (event is PlayerEvent.Error || event is PlayerEvent.Ended) {
                failed = true
                onActiveChange(false)
            }
        }
    }

    val state by activeEngine.state.collectAsState()
    LaunchedEffect(state.started, failed) {
        onActiveChange(state.started && !failed)
    }

    Box(modifier.fillMaxSize()) {
        VideoSurface(activeEngine, Modifier.fillMaxSize())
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
