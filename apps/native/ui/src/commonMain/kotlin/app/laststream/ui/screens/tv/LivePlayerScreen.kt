package app.laststream.ui.screens.tv

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvTime
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIconButton
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsText
import app.laststream.ui.design.isBackOrBackspace
import app.laststream.ui.design.isConfirm
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.SensitiveGuard
import kotlinx.coroutines.delay

/** Délai sans première image avant de passer au flux suivant (player.ts : 20 s). */
private const val STALL_MS = 20_000L
/** Bandeau masqué après 4 s sans interaction. */
private const val BANNER_MS = 4_000L

/** Action d'une touche dans le direct, null si la touche ne le concerne pas. */
internal enum class LiveKey { Back, Up, Down, Toggle, Pause }

internal fun liveKeyOf(e: KeyEvent): LiveKey? = when {
    e.isBackOrBackspace() -> LiveKey.Back
    e.key == Key.DirectionUp || e.key == Key.ChannelUp || e.key == Key.PageUp -> LiveKey.Up
    e.key == Key.DirectionDown || e.key == Key.ChannelDown || e.key == Key.PageDown -> LiveKey.Down
    e.key == Key.Spacebar || e.key == Key.MediaPlayPause -> LiveKey.Pause
    e.isConfirm() -> LiveKey.Toggle
    else -> null
}

/**
 * Direct plein écran d'une chaîne (lecteur TV du web) : lecture par le `PlayerEngine` (HLS, mpv), bascule sur le flux
 * suivant en cas d'erreur ou d'attente trop longue, zapping haut / bas (ou Chaîne +/−), bandeau chaîne et programme.
 */
@Composable
fun LivePlayerScreen(start: TvChannel, list: List<TvChannel>) {
    val nav = LocalNavigator.current
    val factory = LocalPlayerEngineFactory.current
    val engine = remember { factory() }
    val session = remember { LiveSession(list.ifEmpty { listOf(start) }, start) }
    var banner by remember { mutableStateOf(true) }
    var wake by remember { mutableIntStateOf(0) }
    val focus = remember { FocusRequester() }
    val ch = session.channel
    val started by produceState(false, engine) { engine.state.collect { value = it.started } }

    LivePlayback(engine, session)
    LaunchedEffect(wake, session.index) {
        banner = true
        delay(BANNER_MS)
        banner = false
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    fun onKey(k: LiveKey): Boolean {
        when (k) {
            LiveKey.Back -> nav.back()
            LiveKey.Up -> session.zap(-1)
            LiveKey.Down -> session.zap(1)
            LiveKey.Toggle -> if (banner) banner = false else wake++
            LiveKey.Pause -> engine.setPaused(!engine.state.value.paused)
        }
        return true
    }
    Box(
        Modifier.fillMaxSize().background(LocalLsColors.current.shade)
            .onPreviewKeyEvent { e -> e.type == KeyEventType.KeyDown && liveKeyOf(e)?.let(::onKey) == true }
            .pointerInput(Unit) { detectTapGestures { wake++ } }
            .navLeaf()
            .focusRequester(focus).focusable(),
    ) {
        VideoSurface(engine, Modifier.fillMaxSize())
        SensitiveGuard(engine)
        if (session.failed) LiveError(ch, { session.retry() }, { nav.back() })
        AnimatedVisibility(banner || !started, enter = fadeIn(), exit = fadeOut()) {
            LiveBanner(ch, onBack = { nav.back() }, onPrev = { session.zap(-1) }, onNext = { session.zap(1) }, canZap = session.list.size > 1)
        }
    }
}

/**
 * Lecture du flux courant : relancée à chaque changement de flux ([LiveSession.token]) ; flux suivant si le moteur
 * signale une erreur ou n'a pas d'image après [STALL_MS] ; moteur libéré en quittant l'écran.
 */
@Composable
private fun LivePlayback(engine: PlayerEngine, session: LiveSession) {
    LaunchedEffect(session.token) {
        val url = session.url ?: return@LaunchedEffect session.fail()
        engine.load(url)
        delay(STALL_MS)
        if (!engine.state.value.started) session.fail()
    }
    LaunchedEffect(engine) { engine.events.collect { if (it is PlayerEvent.Error) session.fail() } }
    DisposableEffect(engine) { onDispose { engine.stop(); engine.release() } }
}

/** Programme en cours d'une chaîne (relu chaque minute). */
@Composable
private fun currentProgram(ch: TvChannel): EpgProgram? {
    val graph = LocalAppGraph.current
    val now by rememberMinuteTick()
    val programs by produceState<List<EpgProgram>>(emptyList(), ch.epgId) {
        value = runCatching { graph.tv.programs(listOf(ch.epgId), now - 3600, now + 4 * 3600) }.getOrDefault(emptyList())
    }
    return programs.firstOrNull { it.start <= now && now < it.stop }
}

@Composable
private fun LiveBanner(ch: TvChannel, onBack: () -> Unit, onPrev: () -> Unit, onNext: () -> Unit, canZap: Boolean) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val t = TvStrings.current
    val p = currentProgram(ch)
    Box(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(colors.shade.copy(alpha = 0.8f), colors.shade.copy(alpha = 0f))))
                .padding(horizontal = metrics.gutter, vertical = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            LsIconButton(LsIcons.Back, onBack, Strings.back, tint = colors.onMedia)
            ChannelMark(ch, logoHeight = 28.dp)
            LsText(ch.name, style = type.rowTitle, color = colors.onMedia, maxLines = 1)
            LiveBadge(t.live)
        }
        Column(
            Modifier.align(Alignment.BottomStart).fillMaxWidth()
                .background(Brush.verticalGradient(listOf(colors.shade.copy(alpha = 0f), colors.shade.copy(alpha = 0.85f))))
                .padding(horizontal = metrics.gutter, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (p != null) ProgramLine(p)
            if (canZap) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LsButton("CH −", onPrev, kind = LsButtonKind.Ghost)
                    LsButton("CH +", onNext, kind = LsButtonKind.Ghost)
                }
            }
        }
    }
}

@Composable
private fun ProgramLine(p: EpgProgram) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val now by rememberMinuteTick()
    val off = utcOffsetMinutes(now * 1000)
    Column(Modifier.widthIn(max = 720.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(p.title, style = type.sectionTitle, color = colors.onMedia, maxLines = 2)
        LsText(TvTime.hhmm(p.start, off) + " – " + TvTime.hhmm(p.stop, off) + (if (p.category.isBlank()) "" else " · " + p.category), style = type.meta, color = colors.onMedia.copy(alpha = 0.8f), maxLines = 1)
        LsProgressBar(TvGuideRules.progress(p.start, p.stop, now), height = 5.dp, rounded = true)
    }
}

@Composable
private fun LiveError(ch: TvChannel, onRetry: () -> Unit, onBack: () -> Unit) {
    val colors = LocalLsColors.current
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        LsText(TvStrings.current.channelUnavailable, style = LocalLsType.current.sectionTitle, color = colors.onMedia)
        LsText(ch.name, Modifier.padding(top = 6.dp), style = LocalLsType.current.body15, color = colors.onMedia.copy(alpha = 0.7f))
        Row(Modifier.padding(top = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(Strings.retry, onRetry, focusRequester = focus)
            LsButton(Strings.back, onBack, kind = LsButtonKind.Ghost)
        }
    }
}

/** Libellés communs du catalogue partagé. */
private object Strings {
    val back: String get() = app.laststream.core.i18n.Strings.current.back
    val retry: String get() = app.laststream.core.i18n.Strings.current.retry
}
