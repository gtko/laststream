package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipSegment
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.PlayerState
import app.laststream.player.VideoSurface
import app.laststream.player.createPlayerEngine
import app.laststream.ui.design.Dpad
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.dpad
import app.laststream.ui.design.isBack
import app.laststream.ui.design.isConfirm
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.settings.rememberAppPreferences
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** Plein écran de la fenêtre (bureau), fourni par l'app de bureau ; absent ailleurs (bouton masqué). */
@Stable
interface WindowControls {
    val isFullscreen: Boolean
    fun toggleFullscreen()
}

val LocalWindowControls = staticCompositionLocalOf<WindowControls?> { null }

/** Fabrique du moteur de lecture (remplacée par un faux moteur dans les tests). */
val LocalPlayerEngineFactory = staticCompositionLocalOf<() -> PlayerEngine> { { createPlayerEngine() } }

/** Mise en scène de l'écran, pour les tests et captures : commandes affichées d'office, panneau ouvert. */
internal val LocalPlayerPreview = staticCompositionLocalOf<PlayerPanel?> { null }

/**
 * Lecteur plein écran (apps/web/src/player, player-ui.css) : image mpv sous des commandes Compose. Titre en haut, barre de
 * position et boutons en bas, panneaux à droite, écran de préparation pendant la recherche des sources, repli sur la
 * source suivante en cas d'erreur. Télécommande « comme Netflix » ([PlayerRemote]), souris (survol, double-clic plein
 * écran, Espace, flèches), toucher (toucher = commandes, double toucher = ±10 s).
 */
@Composable
fun PlayerScreen(request: PlayRequest) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val prefs = rememberAppPreferences()
    val metrics = Ls.metrics
    val colors = Ls.colors
    val input = Ls.input
    val window = LocalWindowControls.current
    val preview = LocalPlayerPreview.current
    val factory = LocalPlayerEngineFactory.current
    val engine = remember { factory() }
    val scope = rememberCoroutineScope()
    val session = remember {
        val lowEnd = metrics.isTv && engine.capabilities.maxVideoHeight in 1..1080
        PlayerSession(engine, graph, prefs, scope, request, lowEnd)
    }
    val ps = engine.state.collectAsState()
    val toast = rememberToastState()
    val tv = metrics.isTv
    val desktop = metrics.device == LsDevice.Desktop

    var uiShown by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf(preview ?: PlayerPanel.None) }
    var focusKind by remember { mutableStateOf(PlayerRemote.Focus.None) }
    var wakeTick by remember { mutableIntStateOf(0) }
    var remaining by remember { mutableStateOf(false) }
    var swallow by remember { mutableStateOf<Key?>(null) }
    var lastWake by remember { mutableStateOf(0L) }
    val rootFocus = remember { FocusRequester() }
    val playFocus = remember { FocusRequester() }
    val seekFocus = remember { FocusRequester() }
    val errorFocus = remember { FocusRequester() }
    val cancelFocus = remember { FocusRequester() }
    val panelFocus = remember { FocusRequester() }
    val skipFocus = remember { FocusRequester() }
    var skipFocused by remember { mutableStateOf(false) }
    val skipOffer by rememberSkipOffer(session, ps)
    var focusAsk by remember { mutableStateOf<Pair<Int, FocusRequester>?>(null) }
    val ripple = remember { Animatable(1f) }
    var rippleFwd by remember { mutableStateOf(true) }
    var rippleOn by remember { mutableStateOf(false) }

    fun focusLater(fr: FocusRequester) { focusAsk = ((focusAsk?.first ?: 0) + 1) to fr }
    fun wake() { wakeTick++ }
    fun show(focusDefault: Boolean) {
        uiShown = true
        wake()
        if (focusDefault) focusLater(
            when (session.phase) {
                PlayerPhase.Error -> errorFocus
                PlayerPhase.Searching, PlayerPhase.Loading -> cancelFocus
                PlayerPhase.Playing -> playFocus
            },
        )
    }
    fun hide() {
        if (preview != null) return
        uiShown = false
        focusKind = PlayerRemote.Focus.None
        runCatching { rootFocus.requestFocus() }
    }
    val ready = { session.phase == PlayerPhase.Playing }
    fun togglePlay() { if (ready()) engine.setPaused(!engine.state.value.paused) }
    fun seekBy(by: Double, showRipple: Boolean) {
        if (!ready()) return
        engine.seekRelative(by)
        if (showRipple) {
            rippleFwd = by > 0
            scope.launch {
                rippleOn = true
                ripple.snapTo(0f)
                ripple.animateTo(1f, tween(550))
                rippleOn = false
            }
        }
    }
    fun openPanel(p: PlayerPanel) {
        panel = if (panel == p) PlayerPanel.None else p
        wake()
        if (panel != PlayerPanel.None) focusLater(panelFocus)
    }
    fun closePanel() {
        panel = PlayerPanel.None
        wake()
        if (tv || input.isRemote) focusLater(playFocus)
    }
    fun leave() { nav.back() }
    fun onBack() {
        if (desktop) {
            when {
                panel != PlayerPanel.None -> closePanel()
                window?.isFullscreen == true -> window.toggleFullscreen()
                else -> leave()
            }
            return
        }
        when (PlayerRemote.back(panel != PlayerPanel.None, uiShown && session.phase == PlayerPhase.Playing)) {
            PlayerRemote.BackStep.Panel -> closePanel()
            PlayerRemote.BackStep.Hide -> hide()
            PlayerRemote.BackStep.Leave -> leave()
        }
    }

    // Démarrage, fin, erreurs, début de lecture.
    LaunchedEffect(session) {
        session.start()
        runCatching { rootFocus.requestFocus() }
    }
    LaunchedEffect(engine) {
        engine.events.collect { ev ->
            when (ev) {
                is PlayerEvent.Error -> session.onError(ev.message)
                PlayerEvent.Ended -> if (!(prefs.autoNext && session.playNext())) {
                    session.saveProgress(finished = true)
                    leave()
                }
            }
        }
    }
    LaunchedEffect(engine) { engine.state.collect { if (it.started) session.onStarted() } }
    // Progression enregistrée régulièrement pendant la lecture, et à la sortie.
    LaunchedEffect(session) {
        while (true) {
            delay(PlayerRemote.SAVE_EVERY_MS)
            val s = engine.state.value
            if (s.started && !s.paused) session.saveProgress()
        }
    }
    DisposableEffect(engine) {
        onDispose {
            session.saveProgress()
            engine.stop()
            engine.release()
        }
    }
    // Masquage après inactivité (UI_IDLE_MS du web), sauf panneau ouvert ou préparation.
    LaunchedEffect(uiShown, wakeTick, panel, session.phase) {
        if (uiShown && panel == PlayerPanel.None && session.phase == PlayerPhase.Playing && preview == null) {
            delay(PlayerRemote.IDLE_MS)
            hide()
        }
    }
    LaunchedEffect(focusAsk) {
        val fr = focusAsk?.second ?: return@LaunchedEffect
        repeat(12) {
            delay(16)
            if (runCatching { fr.requestFocus(FocusDirection.Enter) }.getOrDefault(false)) return@LaunchedEffect
            if (runCatching { fr.requestFocus(); true }.getOrDefault(false)) return@LaunchedEffect
        }
    }
    // Bouton « Passer… » : pris par la sélection quand il apparaît pendant que les commandes sont masquées.
    // Quand l'offre disparaît alors que le bouton a le focus, le drapeau retombe (sinon OK serait ignoré) et la racine reprend la main.
    LaunchedEffect(skipOffer) {
        if (skipOffer == null) {
            val hadFocus = skipFocused
            skipFocused = false
            if (hadFocus) focusLater(rootFocus)
        }
    }
    LaunchedEffect(skipOffer, uiShown, panel) {
        if (skipOffer != null && !uiShown && panel == PlayerPanel.None && (tv || input.isRemote)) focusLater(skipFocus)
    }
    LaunchedEffect(session.notice) {
        session.notice?.let { toast.show(it); session.notice = null }
    }
    // Phase d'erreur : la sélection va au bouton « Réessayer ».
    LaunchedEffect(session.phase) {
        if (session.phase == PlayerPhase.Error && (tv || input.isRemote)) focusLater(errorFocus)
    }
    val bufferingLong by produceState(false, engine) {
        snapshotFlow { ps.value.buffering && ps.value.started }.collectLatest { b ->
            if (b) { delay(PlayerRemote.BUFFERING_DELAY_MS); value = true } else value = false
        }
    }

    fun handleKey(e: KeyEvent): Boolean {
        if (e.type == KeyEventType.KeyUp) {
            if (swallow == e.key) { swallow = null; return true }
            return false
        }
        if (e.type != KeyEventType.KeyDown) return false
        if (e.isBack()) { swallow = e.key; onBack(); return true }
        when (e.key) {
            Key.MediaPlayPause -> { togglePlay(); show(false); return true }
            Key.MediaPlay -> { if (ready()) engine.setPaused(false); return true }
            Key.MediaPause -> { if (ready()) engine.setPaused(true); show(false); return true }
            Key.MediaFastForward -> { seekBy(PlayerRemote.STEP_SEC, true); return true }
            Key.MediaRewind -> { seekBy(-PlayerRemote.STEP_SEC, true); return true }
        }
        if (panel != PlayerPanel.None) { wake(); return false }
        if (desktop) {
            when (e.key) {
                Key.Spacebar, Key.K -> { togglePlay(); wake(); swallow = e.key; return true }
                Key.DirectionLeft -> { seekBy(-PlayerRemote.STEP_SEC, false); wake(); return true }
                Key.DirectionRight -> { seekBy(PlayerRemote.STEP_SEC, false); wake(); return true }
                Key.DirectionUp -> { engine.setVolume((engine.state.value.volume + 5).coerceAtMost(100)); wake(); return true }
                Key.DirectionDown -> { engine.setVolume((engine.state.value.volume - 5).coerceAtLeast(0)); wake(); return true }
                Key.F -> { window?.toggleFullscreen(); return true }
                Key.M -> { engine.setMuted(!engine.state.value.muted); wake(); return true }
                Key.N -> { session.playNext(); return true }
            }
            if (e.isConfirm() && focusKind == PlayerRemote.Focus.None) { togglePlay(); wake(); swallow = e.key; return true }
            wake()
            return false
        }
        val k = when {
            e.isConfirm() -> PlayerRemote.Key.Ok
            else -> when (e.dpad()) {
                Dpad.Up -> PlayerRemote.Key.Up
                Dpad.Down -> PlayerRemote.Key.Down
                Dpad.Left -> PlayerRemote.Key.Left
                Dpad.Right -> PlayerRemote.Key.Right
                null -> return false
            }
        }
        val pending = session.phase != PlayerPhase.Playing
        return when (val a = PlayerRemote.key(k, uiShown, focusKind, pending)) {
            null -> { wake(); false }
            PlayerRemote.Action.Reveal -> { show(true); true }
            PlayerRemote.Action.TogglePlay -> {
                togglePlay()
                show(focusKind == PlayerRemote.Focus.None)
                swallow = e.key
                true
            }
            is PlayerRemote.Action.Seek -> {
                seekBy(a.by, true)
                wake()
                if (focusKind != PlayerRemote.Focus.Seek) focusLater(seekFocus)
                true
            }
            is PlayerRemote.Action.Move -> {
                wake()
                if (focusKind == PlayerRemote.Focus.Seek && a.dir == Dpad.Down) { focusLater(playFocus); true } else false
            }
        }
    }

    val episodeLine = episodeLine(session)
    val title = session.request.title
    val reportFocus = remember { { f: PlayerRemote.Focus -> focusKind = f } }
    CompositionLocalProvider(LocalPlayerFocus provides reportFocus) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .background(colors.shade)
                .onPreviewKeyEvent { !(skipFocused && it.isConfirm()) && handleKey(it) }
                .pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) {
                            val ev = awaitPointerEvent(PointerEventPass.Initial)
                            if (ev.type == PointerEventType.Move && ev.changes.firstOrNull()?.type == PointerType.Mouse) {
                                val now = systemNowMillis()
                                if (!uiShown) uiShown = true
                                if (now - lastWake > 250) { lastWake = now; wake() }
                            }
                        }
                    }
                }
                .focusRequester(rootFocus)
                .onFocusChanged { if (it.isFocused) focusKind = PlayerRemote.Focus.None }
                .focusable(),
        ) {
            val wide = maxWidth >= 900.dp
            VideoSurface(engine, Modifier.fillMaxSize())
            // Toucher et clic sur l'image (sous les commandes).
            Box(
                Modifier.fillMaxSize().pointerInput(Unit) {
                    detectTapGestures(
                        onTap = {
                            if (panel != PlayerPanel.None) closePanel()
                            else if (input.isTouch) { if (uiShown) hide() else show(false) }
                            else { togglePlay(); wake() }
                        },
                        onDoubleTap = { o ->
                            if (input.isTouch) { seekBy(if (o.x > size.width / 2) PlayerRemote.STEP_SEC else -PlayerRemote.STEP_SEC, true); wake() }
                            else window?.toggleFullscreen()
                        },
                    )
                },
            )
            if (session.phase == PlayerPhase.Playing) {
                PauseLayer(ps, uiShown, title.logoUrl, title.title, episodeLine, session.currentEpisode?.overview ?: title.overview)
                if (bufferingLong) SpinnerRing(54.dp, 4.dp, 900, Modifier.align(Alignment.Center))
            }
            if (rippleOn) SeekRipple(rippleFwd, ripple.asState())

            // Voiles du haut et du bas (`.lp::before`, `.lp::after`).
            val veil by animateFloatAsState(if (uiShown) 1f else 0f, tween(300), label = "veil")
            Box(
                Modifier.fillMaxWidth().height(160.dp).graphicsLayer { alpha = veil }
                    .background(Brush.verticalGradient(listOf(colors.shade.copy(alpha = 0.7f), colors.shade.copy(alpha = 0f)))),
            )
            Box(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().height(240.dp).graphicsLayer { alpha = veil }
                    .background(Brush.verticalGradient(listOf(colors.shade.copy(alpha = 0f), colors.shade.copy(alpha = 0.82f)))),
            )

            if (!tv && session.phase == PlayerPhase.Playing) {
                CenterButtons(ps, uiShown && panel == PlayerPanel.None, input.isTouch, onToggle = { togglePlay(); wake() }, onSeek = { seekBy(it, false); wake() })
            }

            val hPad = (maxWidth.value * 0.04f).coerceIn(20f, 64f).dp
            AnimatedVisibility(uiShown || session.phase != PlayerPhase.Playing, enter = fadeIn(tween(300)), exit = fadeOut(tween(300))) {
                TopBar(title.title, episodeLine, hPad, showActions = session.phase == PlayerPhase.Playing, onBack = { leave() }, onSettings = { openPanel(PlayerPanel.Speed) }, settingsOpen = panel == PlayerPanel.Speed)
            }
            AnimatedVisibility(
                uiShown && session.phase == PlayerPhase.Playing,
                Modifier.align(Alignment.BottomStart),
                enter = fadeIn(tween(300)) + slideInVertically(tween(300)) { it / 20 },
                exit = fadeOut(tween(300)) + slideOutVertically(tween(300)) { it / 20 },
            ) {
                Column(Modifier.fillMaxWidth().padding(start = hPad, end = hPad, bottom = 20.dp)) {
                    SeekBar(ps, { engine.seek(it); wake() }, focusRequester = seekFocus)
                    BottomRow(
                        ps, session, wide, desktop, input.isTouch && !wide, remaining, { remaining = !remaining },
                        playFocus, panel, ::openPanel, onToggle = { togglePlay(); wake() }, onSeek = { seekBy(it, false); wake() },
                        window = if (desktop) window else null, onNext = { session.playNext() },
                    )
                }
            }

            SkipOffer(skipOffer, panel == PlayerPanel.None, uiShown, hPad, skipFocus, { skipFocused = it }) { session.activateSkip(it) }

            // Préparation et erreur.
            PreparingLayer(session, ps, episodeLine, hPad, cancelFocus, { focusKind = PlayerRemote.Focus.Control }) { leave() }
            ErrorLayer(session, errorFocus, { focusKind = PlayerRemote.Focus.Control }, { openPanel(PlayerPanel.Sources) }) { leave() }

            // Panneaux à droite, vidéo assombrie.
            val dim by animateFloatAsState(if (panel != PlayerPanel.None) 1f else 0f, tween(300), label = "dim")
            if (dim > 0f) {
                Box(
                    Modifier.fillMaxSize().graphicsLayer { alpha = dim }.background(colors.shade.copy(alpha = 0.45f))
                        .pointerInput(Unit) { detectTapGestures { closePanel() } },
                )
            }
            AnimatedVisibility(
                panel != PlayerPanel.None,
                Modifier.align(Alignment.CenterEnd),
                enter = slideInHorizontally(tween(260)) { it } + fadeIn(tween(260)),
                exit = slideOutHorizontally(tween(200)) { it } + fadeOut(tween(200)),
            ) {
                var shownPanel by remember { mutableStateOf(panel) }
                if (panel != PlayerPanel.None) shownPanel = panel
                Box(Modifier.focusRequester(panelFocus).onFocusChanged { if (it.hasFocus) focusKind = PlayerRemote.Focus.Control }) {
                    when (shownPanel) {
                        PlayerPanel.Tracks -> SidePanel(tx("Audio et sous-titres", "Audio and subtitles"), null, wide = wide, onClose = { closePanel() }) {
                            TracksPanel(ps, { k, id -> engine.selectTrack(k, id) }, remember { FocusRequester() })
                        }
                        PlayerPanel.Speed -> SidePanel(tx("Réglages", "Settings"), null, wide = false, onClose = { closePanel() }) {
                            SpeedPanel(ps) { engine.setSpeed(it) }
                        }
                        PlayerPanel.Sources -> SidePanel(Strings.current.sources, session.current?.label, wide = false, onClose = { closePanel() }) {
                            SourcesPanel(session.sources, session.current) { session.switchTo(it); closePanel() }
                        }
                        PlayerPanel.None -> {}
                    }
                }
            }
            LsToastHost(toast, Modifier.align(Alignment.BottomCenter).padding(bottom = 110.dp))
        }
    }
}

/** Écran de préparation (recherche des sources, connexion, mémoire tampon) avec la barre du haut transparente. */
@Composable
private fun PreparingLayer(session: PlayerSession, ps: State<PlayerState>, episodeLine: String?, hPad: androidx.compose.ui.unit.Dp, cancelFocus: FocusRequester, onControlFocus: () -> Unit, onCancel: () -> Unit) {
    if (session.phase != PlayerPhase.Searching && session.phase != PlayerPhase.Loading) return
    val title = session.request.title
    val step by remember { derivedStateOf { loadingStep(session.phase, ps) } }
    Box(Modifier.fillMaxSize().onFocusChanged { if (it.hasFocus) onControlFocus() }) {
        LoadingView(
            title.backdropUrl, title.logoUrl, title.title, episodeLine, step,
            when (step) {
                0 -> Strings.current.searchingSources
                1 -> tx("Connexion à la source…", "Connecting to the source…")
                else -> tx("Mise en mémoire tampon…", "Buffering…")
            },
            session.current?.let { SourceChoice.qualityTag(it) ?: it.origin },
            onCancel = onCancel, cancelFocus = cancelFocus,
        )
    }
    Box(Modifier.fillMaxWidth()) {
        TopBar(title.title, null, hPad, showActions = false, onBack = onCancel, onSettings = {}, settingsOpen = false, transparentTitle = true)
    }
}

/** Écran d'erreur : « Réessayer », « Sources », « Retour ». */
@Composable
private fun ErrorLayer(session: PlayerSession, retryFocus: FocusRequester, onControlFocus: () -> Unit, onSources: () -> Unit, onBack: () -> Unit) {
    if (session.phase != PlayerPhase.Error) return
    Box(Modifier.fillMaxSize().onFocusChanged { if (it.hasFocus) onControlFocus() }) {
        ErrorView(
            session.errorMessage ?: Strings.current.somethingWentWrong,
            canChooseSource = session.sources.size > 1,
            onRetry = { session.retry() },
            onSources = onSources,
            onBack = onBack,
            retryFocus = retryFocus,
        )
    }
}

/** Bouton « Passer… » en bas à droite, au-dessus de la barre quand les commandes sont affichées. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.SkipOffer(
    offer: SkipSegment?,
    visible: Boolean,
    controlsShown: Boolean,
    hPad: androidx.compose.ui.unit.Dp,
    focus: FocusRequester,
    onFocus: (Boolean) -> Unit,
    onSkip: (SkipSegment) -> Unit,
) {
    if (offer == null || !visible) return
    Box(
        Modifier.align(Alignment.BottomEnd).padding(end = hPad, bottom = if (controlsShown) 120.dp else 48.dp).onFocusChanged { onFocus(it.hasFocus) },
    ) { SkipButton(offer, { onSkip(offer) }, focus) }
}

/** « S1 · É2 · Titre de l'épisode » pour une série, null pour un film. */
private fun episodeLine(session: PlayerSession): String? {
    val r = session.request
    val s = r.season ?: return null
    val e = r.episode ?: return null
    val name = session.currentEpisode?.title?.takeIf { it.isNotBlank() }
    return listOfNotNull("S$s", tx("É", "E") + e, name).joinToString(" · ")
}

/** Étape de préparation : 0 sources, 1 connexion, 2 mémoire tampon. */
private fun loadingStep(phase: PlayerPhase, ps: State<PlayerState>): Int = when {
    phase == PlayerPhase.Searching -> 0
    ps.value.bufferedAheadSec > 0 || ps.value.durationSec > 0 -> 2
    else -> 1
}

/** Écran de pause : vidéo en pause et commandes masquées (lit `paused` au plus près). */
@Composable
private fun PauseLayer(ps: State<PlayerState>, uiShown: Boolean, logo: String?, title: String, episodeLine: String?, synopsis: String?) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    AnimatedVisibility(paused && !uiShown, enter = fadeIn(tween(400)), exit = fadeOut(tween(200))) {
        PauseOverlay(logo, title, episodeLine, synopsis)
    }
}

/** Barre du haut (`.lp-top`) : Retour, titre et épisode, réglages. */
@Composable
private fun TopBar(title: String, sub: String?, hPad: androidx.compose.ui.unit.Dp, showActions: Boolean, onBack: () -> Unit, onSettings: () -> Unit, settingsOpen: Boolean, transparentTitle: Boolean = false) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    Row(
        Modifier.fillMaxWidth().padding(horizontal = hPad, vertical = 22.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        PlayerButton(LsPlayerIcons.Back, tx("Retour (Échap)", "Back (Esc)"), onBack, background = colors.surface.copy(alpha = 0.55f), bordered = true)
        Column(Modifier.weight(1f)) {
            if (!transparentTitle) {
                val size = if (metrics.isMobile) 17f else 22f
                LsText(title, style = Ls.type.heroTitle.copy(fontSize = size.sp, letterSpacing = 0.sp), color = colors.text, maxLines = 1)
                if (sub != null) LsText(sub, Modifier.padding(top = 2.dp), style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = colors.muted, maxLines = 1)
            }
        }
        if (showActions) PlayerButton(LsPlayerIcons.Gear, tx("Réglages (vitesse)", "Settings (speed)"), onSettings, active = settingsOpen)
    }
}

/** Boutons centraux (`.lp-center`) : −10 s, lecture / pause, +10 s ; au doigt, ou à la souris quand la vidéo est en pause. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.CenterButtons(ps: State<PlayerState>, shown: Boolean, touch: Boolean, onToggle: () -> Unit, onSeek: (Double) -> Unit) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    val visible = shown && (touch || paused)
    val a by animateFloatAsState(if (visible) 1f else 0f, tween(300), label = "center")
    if (a <= 0f) return
    val colors = Ls.colors
    val bg = colors.bg.copy(alpha = 0.55f)
    Row(
        Modifier.align(Alignment.Center).graphicsLayer { alpha = a },
        horizontalArrangement = Arrangement.spacedBy(64.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { onSeek(-PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
        PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), onToggle, size = 92.dp, iconSize = 42.dp, background = bg, bordered = true)
        PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { onSeek(PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
    }
}

/** Ligne du bas (`.lp-row`) : lecture, ±10 s, volume, temps, heure de fin ; épisode suivant, pistes, sources, plein écran. */
@Composable
private fun BottomRow(
    ps: State<PlayerState>,
    session: PlayerSession,
    wide: Boolean,
    desktop: Boolean,
    compactTouch: Boolean,
    remaining: Boolean,
    onToggleRemaining: () -> Unit,
    playFocus: FocusRequester,
    panel: PlayerPanel,
    openPanel: (PlayerPanel) -> Unit,
    onToggle: () -> Unit,
    onSeek: (Double) -> Unit,
    window: WindowControls?,
    onNext: () -> Unit,
) {
    val engine = session.engine
    val paused by remember { derivedStateOf { ps.value.paused } }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (!compactTouch) {
                PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), onToggle, focusRequester = playFocus)
                PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { onSeek(-PlayerRemote.STEP_SEC) })
                PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { onSeek(PlayerRemote.STEP_SEC) })
            }
            if (desktop) VolumeControl(ps, { engine.setMuted(it) }, { engine.setVolume(it); if (it > 0) engine.setMuted(false) })
            Box(Modifier.padding(start = 10.dp)) { TimeLabel(ps, remaining, onToggleRemaining) }
            EndsLabel(ps)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (session.nextEpisode != null) PlayerTextButton(LsPlayerIcons.Next, Strings.current.nextEpisode, onNext, showLabel = wide)
            PlayerTextButton(LsPlayerIcons.Tracks, tx("Audio et sous-titres", "Audio and subtitles"), { openPanel(PlayerPanel.Tracks) }, active = panel == PlayerPanel.Tracks, showLabel = wide)
            PlayerTextButton(LsPlayerIcons.Source, Strings.current.sources, { openPanel(PlayerPanel.Sources) }, active = panel == PlayerPanel.Sources, showLabel = wide)
            if (window != null) {
                PlayerButton(if (window.isFullscreen) LsPlayerIcons.FullExit else LsPlayerIcons.Full, tx("Plein écran (F)", "Full screen (F)"), { window.toggleFullscreen() })
            }
        }
    }
}
