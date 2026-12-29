package app.laststream.ui.screens.detail

import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.isBack
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.settings.rememberAppPreferences
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Contrôleur d'aperçu de carte branché sur les rangées (survol bureau et focus prolongé TV).
 * L'état est exposé via [StateFlow] et collecté uniquement dans le calque d'aperçu, jamais dans les cartes :
 * zéro recomposition supplémentaire lors de la navigation au clavier/télécommande.
 */
@Stable
class CardPreviewHost(
    private val clock: () -> Long = ::systemNowMillis,
) {
    private val controller = CardPreviewController()
    private val _state = MutableStateFlow<CardPreviewState>(CardPreviewState.Hidden)
    val state: StateFlow<CardPreviewState> = _state.asStateFlow()

    var cardAllowed: Boolean = true
    var trailerAllowed: Boolean = true
    var anchorBounds: Rect? = null
        private set
    private var hoveringPreview: Boolean = false
    private var engagedCardId: String? = null

    fun onCardFocus(title: TitleSummary, focused: Boolean, bounds: Rect? = null) {
        if (focused) {
            engagedCardId = title.id
            if (bounds != null && !bounds.isEmpty) anchorBounds = bounds
            _state.value = controller.onCardEngaged(title, clock(), cardAllowed)
        } else if (engagedCardId == title.id) {
            engagedCardId = null
            if (!hoveringPreview) _state.value = controller.onCardDisengaged(title.id)
        }
    }

    fun onCardHover(title: TitleSummary, hovered: Boolean, bounds: Rect? = null) {
        if (hovered) {
            engagedCardId = title.id
            if (bounds != null && !bounds.isEmpty) anchorBounds = bounds
            _state.value = controller.onCardEngaged(title, clock(), cardAllowed)
        } else if (engagedCardId == title.id) {
            engagedCardId = null
            if (!hoveringPreview) _state.value = controller.onCardDisengaged(title.id)
        }
    }

    fun onPreviewHover(hovered: Boolean) {
        hoveringPreview = hovered
        if (!hovered && engagedCardId == null) {
            _state.value = controller.onDismiss()
        }
    }

    fun tick(nowMs: Long = clock()) {
        val next = controller.onTick(nowMs)
        _state.value = if (next is CardPreviewState.Visible && !trailerAllowed && next.trailerActive) {
            next.copy(trailerActive = false)
        } else {
            next
        }
    }

    fun onDetailLoaded(detail: TitleDetail, preferredLang: String) {
        val next = controller.onDetailLoaded(detail, preferredLang)
        _state.value = next
    }

    fun dismiss() {
        engagedCardId = null
        hoveringPreview = false
        anchorBounds = null
        _state.value = controller.onDismiss()
    }
}

private class CardPreviewBounds {
    var rect: Rect = Rect.Zero
}

val LocalCardPreviewHost = staticCompositionLocalOf<CardPreviewHost?> { null }

/**
 * Branche une carte sur [LocalCardPreviewHost] sans lire d'état Compose pendant la composition
 * (zéro recomposition supplémentaire par pas de focus).
 */
@Composable
fun Modifier.cardPreviewTarget(title: TitleSummary): Modifier {
    val host = LocalCardPreviewHost.current ?: return this
    val hoverSource = remember { MutableInteractionSource() }
    val bounds = remember { CardPreviewBounds() }
    LaunchedEffect(hoverSource, title.id, title.type) {
        hoverSource.interactions.collect { interaction ->
            when (interaction) {
                is HoverInteraction.Enter -> host.onCardHover(title, true, bounds.rect)
                is HoverInteraction.Exit -> host.onCardHover(title, false)
            }
        }
    }
    return this
        .onGloballyPositioned { bounds.rect = it.boundsInRoot() }
        .onFocusChanged { host.onCardFocus(title, it.hasFocus, bounds.rect) }
        .hoverable(hoverSource)
}

/**
 * Enveloppe de page (Accueil, Films, Séries) fournissant [LocalCardPreviewHost] et affichant
 * [CardPreview] en surimpression au-dessus des rangées, ainsi que [TrailerPlayerOverlay] si l'utilisateur
 * clique sur « Bande-annonce » depuis l'aperçu.
 */
@Composable
fun CardPreviewOverlayHost(
    onOpen: (TitleSummary) -> Unit,
    modifier: Modifier = Modifier,
    clock: () -> Long = ::systemNowMillis,
    content: @Composable BoxScope.() -> Unit,
) {
    val host = rememberConfiguredPreviewHost(clock)
    var activeTrailer by remember { mutableStateOf<Pair<String, List<TrailerVideo>>?>(null) }
    var selectedTrailer by remember { mutableStateOf<TrailerVideo?>(null) }

    CompositionLocalProvider(LocalCardPreviewHost provides host) {
        Box(
            modifier
                .fillMaxSize()
                .onPreviewKeyEvent { e ->
                    if (e.isBack() && e.type == KeyEventType.KeyUp && host.state.value is CardPreviewState.Visible) {
                        host.dismiss()
                        true
                    } else {
                        false
                    }
                },
        ) {
            content()
            CardPreviewOverlayLayer(
                host = host,
                clock = clock,
                onOpen = { title -> host.dismiss(); onOpen(title) },
                onPlayTrailer = { visible, key ->
                    host.dismiss()
                    val list = visible.detail?.let { TrailerSelector.candidates(it, Strings.current.code) }
                        .orEmpty()
                        .ifEmpty { listOf(TrailerVideo(key = key)) }
                    activeTrailer = visible.title.title to list
                    selectedTrailer = list.firstOrNull { it.key == key } ?: list.first()
                },
            )
            PreviewTrailerSlot(activeTrailer, selectedTrailer, { selectedTrailer = it }) {
                activeTrailer = null
                selectedTrailer = null
            }
        }
    }
}

@Composable
private fun rememberConfiguredPreviewHost(clock: () -> Long): CardPreviewHost {
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val prefs = rememberAppPreferences()
    val auth by graph.auth.state.collectAsState()
    val kid = (auth as? AuthState.SignedIn)?.profile?.kid == true
    val host = remember(clock) { CardPreviewHost(clock) }
    host.cardAllowed = !metrics.isMobile
    host.trailerAllowed = CardPreviewPolicy.isTrailerAllowed(
        peekVideoOn = prefs.options.peekVideo.on,
        ambientOn = prefs.options.ambient.on,
        trailerAutoplay = prefs.options.trailerAutoplay.value,
        liteMode = perf.lite,
        reducedMotion = perf.reducedMotion,
        kidProfile = kid,
    )
    DisposableEffect(host) { onDispose { host.dismiss() } }
    return host
}

@Composable
private fun PreviewTrailerSlot(
    activeTrailer: Pair<String, List<TrailerVideo>>?,
    selectedTrailer: TrailerVideo?,
    onSelect: (TrailerVideo) -> Unit,
    onClose: () -> Unit,
) {
    if (activeTrailer == null || selectedTrailer == null) return
    TrailerPlayerOverlay(
        title = activeTrailer.first,
        trailers = activeTrailer.second,
        selected = selectedTrailer,
        onSelect = onSelect,
        onClose = onClose,
    )
}

@Composable
private fun BoxScope.CardPreviewOverlayLayer(
    host: CardPreviewHost,
    clock: () -> Long,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (CardPreviewState.Visible, String) -> Unit,
) {
    val state by host.state.collectAsState()
    CardPreviewScheduler(host, state, clock)
    CardPreviewDetailLoader(host, (state as? CardPreviewState.Visible)?.title)
    val visible = state as? CardPreviewState.Visible ?: return
    CardPreviewPlacedSlot(host, visible, onOpen, onPlayTrailer)
}

@Composable
private fun CardPreviewScheduler(host: CardPreviewHost, state: CardPreviewState, clock: () -> Long) {
    LaunchedEffect(state) {
        when (state) {
            is CardPreviewState.Pending -> {
                val wait = (state.openAtMs - clock()).coerceIn(0L, CardPreviewTimings.OPEN_DELAY_MS)
                if (wait > 0L) delay(wait)
                host.tick(maxOf(clock(), state.openAtMs))
            }
            is CardPreviewState.Visible -> {
                if (!state.trailerActive && state.trailerKey != null && host.trailerAllowed) {
                    val wait = (state.trailerAtMs - clock()).coerceIn(0L, CardPreviewTimings.TRAILER_DELAY_MS)
                    if (wait > 0L) delay(wait)
                    host.tick(maxOf(clock(), state.trailerAtMs))
                }
            }
            CardPreviewState.Hidden -> Unit
        }
    }
}

@Composable
private fun CardPreviewDetailLoader(host: CardPreviewHost, visibleTitle: TitleSummary?) {
    val graph = LocalAppGraph.current
    LaunchedEffect(visibleTitle?.id, visibleTitle?.type) {
        val title = visibleTitle ?: return@LaunchedEffect
        val detail = runCatching { graph.catalog.detail(title.type, title.id) }.getOrNull() ?: return@LaunchedEffect
        host.onDetailLoaded(detail, Strings.current.code)
    }
}

@Composable
private fun BoxScope.CardPreviewPlacedSlot(
    host: CardPreviewHost,
    visible: CardPreviewState.Visible,
    onOpen: (TitleSummary) -> Unit,
    onPlayTrailer: (CardPreviewState.Visible, String) -> Unit,
) {
    val metrics = LocalLsMetrics.current
    val density = LocalDensity.current
    val hostBounds = remember { CardPreviewBounds() }
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .onGloballyPositioned { hostBounds.rect = it.boundsInRoot() },
    ) {
        val anchor = host.anchorBounds?.takeUnless { it.isEmpty }
        val viewportH = with(density) { constraints.maxHeight.toDp().value }
        val stageHeight = with(density) {
            val anchorTop = anchor?.let { (it.top - hostBounds.rect.top).toDp().value }
            // La barre du haut du bureau couvre le haut de la scène.
            val covered = if (metrics.hasTopNav) metrics.topbarHeight.value else 0f
            val defaultHeight = (viewportH * 0.56f).coerceIn(320f, 640f)
            val maxHeight = (viewportH * 0.78f).coerceAtLeast(360f)
            CardPreviewLayout.stageHeight(anchorTop, defaultHeight, minHeight = 220f + covered, maxHeight = maxHeight).dp
        }
        val previewModifier = previewPlacementModifier(metrics, anchor, hostBounds.rect, constraints.maxWidth, constraints.maxHeight)
        CardPreview(
            state = visible,
            onOpen = onOpen,
            onPlayTrailer = { key -> onPlayTrailer(visible, key) },
            onDismiss = host::dismiss,
            stageHeight = stageHeight,
            onHoverChange = host::onPreviewHover,
            modifier = previewModifier,
        )
    }
}

@Composable
private fun BoxScope.previewPlacementModifier(
    metrics: app.laststream.ui.design.LsMetrics,
    anchor: Rect?,
    hostRect: Rect,
    maxWidthPx: Int,
    maxHeightPx: Int,
): Modifier {
    if (metrics.hasRail || metrics.hasTopNav) return Modifier.align(Alignment.TopStart)
    if (anchor == null) {
        return Modifier
            .align(Alignment.TopCenter)
            .padding(top = metrics.topbarHeight + 16.dp, start = metrics.gutter, end = metrics.gutter)
    }
    val density = LocalDensity.current
    val pos = CardPreviewLayout.placePopover(
        anchorLeft = anchor.left - hostRect.left,
        anchorTop = anchor.top - hostRect.top,
        anchorWidth = anchor.width,
        anchorHeight = anchor.height,
        popoverWidth = with(density) { 420.dp.toPx() },
        popoverHeight = with(density) { 400.dp.toPx() },
        viewportWidth = maxWidthPx.toFloat(),
        viewportHeight = maxHeightPx.toFloat(),
        margin = with(density) { 16.dp.toPx() },
    )
    return Modifier.offset { IntOffset(pos.x.roundToInt(), pos.y.roundToInt()) }
}
