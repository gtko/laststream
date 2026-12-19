package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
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
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.player.createPlayerEngine
import app.laststream.ui.design.Dpad
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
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
    val lowEnd = remember { metrics.isTv && engine.capabilities.maxVideoHeight in 1..1080 }
    val session = remember { PlayerSession(engine, graph, prefs, scope, request, lowEnd) }
    val extras = remember { PlayerExtras(engine, graph, scope) }
    val notes = remember { PlayerNotes(graph, scope) }
    val who = remember { WhoController(graph.faces, engine, scope, lowEnd, graph.settings) }
    val whoFocus = remember { FocusRequester() }
    val subs = remember { SubtitleTools(engine, graph, scope) { langPrefsOf(prefs, graph.settings.get(SubtitleTools.rememberKey(session.request.title.id))) } }
    remember(session) {
        session.onLoaded = { r, src -> extras.onLoad(r) { session.recapEpisodes(r) }; subs.onLoad(r, src.filename); notes.onLoad(r) }
    }
    var skipFocused by remember { mutableStateOf(false) }
    val ps = engine.state.collectAsState()
    val toast = rememberToastState()
    val tv = metrics.isTv
    val desktop = metrics.device == LsDevice.Desktop

    var uiShown by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf(preview ?: PlayerPanel.None) }
    var focusKind by remember { mutableStateOf(PlayerRemote.Focus.None) }
    var wakeTick by remember { mutableIntStateOf(0) }
    var remaining by remember { mutableStateOf(false) }
    var barPx by remember { mutableIntStateOf(0) }
    var swallow by remember { mutableStateOf<Key?>(null) }
    var lastWake by remember { mutableStateOf(0L) }
    val rootFocus = remember { FocusRequester() }
    val playFocus = remember { FocusRequester() }
    val seekFocus = remember { FocusRequester() }
    val errorFocus = remember { FocusRequester() }
    val cancelFocus = remember { FocusRequester() }
    val panelFocus = remember { FocusRequester() }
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
        if (p == PlayerPanel.Who && panel != p && whoToggle(who, engine, session.request, extras)) { panel = PlayerPanel.None; return }
        if (p != PlayerPanel.None) who.close()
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
    fun overlayOpen() = panel != PlayerPanel.None || (who.open && !desktop)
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
            who.dispose()
            session.saveProgress()
            engine.stop()
            engine.release()
        }
    }
    PlayerFeatureEffects(session, extras, subs) { toast.show(it) }
    LaunchedEffect(engine) { engine.state.collect { if (it.started && !it.paused) notes.onPosition(it.positionSec, it.durationSec) } }
    WhoEffects(who, ps, { session.request }, extras) { panel == PlayerPanel.None && session.phase == PlayerPhase.Playing && preview == null }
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

    fun whoOrBack() = if (who.open) who.close() else onBack()

    val actions = PlayerActions(
        togglePlay = ::togglePlay, seekBy = { seekBy(it, false) }, window = window, engine = engine, session = session,
        extras = extras, openPanel = ::openPanel, clip = { clipNow(panelCtx(session, extras, subs, ps, ::openPanel, ::closePanel) { toast.show(it) }) },
    )

    fun handleKey(e: KeyEvent): Boolean {
        if (e.type == KeyEventType.KeyUp) {
            if (swallow == e.key) { swallow = null; return true }
            return false
        }
        if (e.type != KeyEventType.KeyDown) return false
        if (e.isBack()) { swallow = e.key; whoOrBack(); return true }
        when (e.key) {
            Key.MediaPlayPause -> { togglePlay(); show(false); return true }
            Key.MediaPlay -> { if (ready()) engine.setPaused(false); return true }
            Key.MediaPause -> { if (ready()) engine.setPaused(true); show(false); return true }
            Key.MediaFastForward -> { seekBy(PlayerRemote.STEP_SEC, true); return true }
            Key.MediaRewind -> { seekBy(-PlayerRemote.STEP_SEC, true); return true }
        }
        if (overlayOpen()) { wake(); return false }
        if (desktop) {
            val a = PlayerKeys.action(e.key, e.isShiftPressed)
            if (a != null && actions.run(a)) { wake(); if (a == KeyAction.TogglePlay) swallow = e.key; return true }
            if (e.isConfirm() && focusKind == PlayerRemote.Focus.None) { togglePlay(); wake(); swallow = e.key; return true }
            wake()
            return false
        }
        PlayerKeys.remoteAction(e.key)?.let { return actions.run(it) }
        if (e.isConfirm() && skipFocused) return false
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
    val party = partyStarter(graph, session, nav, scope) { toast.show(it) }
    val reportFocus = remember { { f: PlayerRemote.Focus -> focusKind = f } }
    CompositionLocalProvider(LocalPlayerFocus provides reportFocus) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .background(colors.shade)
                .onPreviewKeyEvent { handleKey(it) }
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
            val barH = with(LocalDensity.current) { barPx.toDp() }
            val bar = BarContext(panel, ::openPanel, tv, wide, notes.available, onParty = party, cinemaOn = notes.cinema.active)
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
                if (who.open) WhoLayer(who, graph, nav, extras, whoFocus, tv || input.isRemote) { who.close(); panel = PlayerPanel.Who; focusLater(panelFocus) }
                else PauseLayer(ps, uiShown, title.logoUrl, title.title, episodeLine, session.currentEpisode?.overview ?: title.overview, extras.cast)
                if (bufferingLong) SpinnerRing(54.dp, 4.dp, 900, Modifier.align(Alignment.Center))
            }
            if (rippleOn) SeekRipple(rippleFwd, ripple.asState())
            if (session.phase == PlayerPhase.Playing && panel == PlayerPanel.None) {
                SkipAndNextLayer(ps, session, extras, subs, prefs.autoNext, tv || input.isRemote) { f ->
                    if (!f && skipFocused) runCatching { rootFocus.requestFocus() }
                    skipFocused = f
                    if (f) focusKind = PlayerRemote.Focus.Control
                }
            }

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
                CenterButtons(ps, uiShown && panel == PlayerPanel.None && !who.open, input.isTouch, onToggle = { togglePlay(); wake() }, onSeek = { seekBy(it, false); wake() })
            }

            val hPad = (maxWidth.value * 0.04f).coerceIn(20f, 64f).dp
            AnimatedVisibility(uiShown || session.phase != PlayerPhase.Playing, enter = fadeIn(tween(300)), exit = fadeOut(tween(300))) {
                TopBar(title.title, episodeLine, hPad, onBack = { leave() }) { if (session.phase == PlayerPhase.Playing) TopActions(bar) }
            }
            AnimatedVisibility(
                uiShown && session.phase == PlayerPhase.Playing,
                Modifier.align(Alignment.BottomStart),
                enter = fadeIn(tween(300)) + slideInVertically(tween(300)) { it / 20 },
                exit = fadeOut(tween(300)) + slideOutVertically(tween(300)) { it / 20 },
            ) {
                Column(Modifier.fillMaxWidth().onSizeChanged { barPx = it.height }.padding(start = hPad, end = hPad, bottom = 20.dp)) {
                    HeatStrip(notes.heatBars(), ps)
                    SeekBar(ps, { engine.seek(it); wake() }, focusRequester = seekFocus, marks = extras::marks, labelAt = { extras.labelAt(it) }, notes = notes::markers)
                    val left = LeftControls(playFocus, { togglePlay(); wake() }, { seekBy(it, false); wake() }, remaining, { remaining = !remaining }, input.isTouch && !wide, desktop)
                    BottomRow(ps, session, left, bar, window = if (desktop) window else null, onNext = { session.playNext() })
                }
            }

            // Préparation et erreur.
            if (session.phase == PlayerPhase.Searching || session.phase == PlayerPhase.Loading) {
                val step by remember { derivedStateOf { loadingStep(session.phase, ps) } }
                Box(Modifier.fillMaxSize().onFocusChanged { if (it.hasFocus) focusKind = PlayerRemote.Focus.Control }) {
                    LoadingView(
                        title.backdropUrl, title.logoUrl, title.title, episodeLine, step,
                        when (step) {
                            0 -> Strings.current.searchingSources
                            1 -> tx("Connexion à la source…", "Connecting to the source…")
                            else -> tx("Mise en mémoire tampon…", "Buffering…")
                        },
                        session.current?.let { SourceChoice.qualityTag(it) ?: it.origin },
                        onCancel = { leave() }, cancelFocus = cancelFocus,
                    )
                }
                Box(Modifier.fillMaxWidth()) {
                    TopBar(title.title, null, hPad, onBack = { leave() }, transparentTitle = true)
                }
            }
            if (session.phase == PlayerPhase.Error) {
                Box(Modifier.fillMaxSize().onFocusChanged { if (it.hasFocus) focusKind = PlayerRemote.Focus.Control }) {
                    ErrorView(
                        session.errorMessage ?: Strings.current.somethingWentWrong,
                        canChooseSource = session.sources.size > 1,
                        onRetry = { session.retry() },
                        onSources = { openPanel(PlayerPanel.Sources) },
                        onBack = { leave() },
                        retryFocus = errorFocus,
                    )
                }
            }

            // Panneaux à droite (`.lp-panel`) et popover « Réagir ici », au-dessus de la barre du bas.
            val ctx = panelCtx(session, extras, subs, ps, ::openPanel, ::closePanel) { toast.show(it) }
            PanelLayer(
                PanelHost(panel, ::closePanel, panelFocus, wide, barH, { if (it) focusKind = PlayerRemote.Focus.Control }),
                ctx, notes, party, PanelTexts(title.title, episodeLine, session.currentEpisode?.overview ?: title.overview, title.rating),
            )
            if (session.phase == PlayerPhase.Playing) NoteFlash(notes.flashes(), barH)
            CinemaIndicator(notes.cinema.active, uiShown)
            if (session.phase == PlayerPhase.Playing) WatchChipLayer(notes, ps, uiShown, { engine.seek(it); wake() }) { toast.show(it) }
            LsToastHost(toast, Modifier.align(Alignment.BottomCenter).padding(bottom = 110.dp))
        }
    }
}
