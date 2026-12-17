package app.laststream.ui.screens.detail

import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.HoverInteraction
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.dp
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
    private var hoveringPreview: Boolean = false
    private var engagedCardId: String? = null

    fun onCardFocus(title: TitleSummary, focused: Boolean) {
        if (focused) {
            engagedCardId = title.id
            _state.value = controller.onCardEngaged(title, clock(), cardAllowed)
        } else if (engagedCardId == title.id) {
            engagedCardId = null
            if (!hoveringPreview) _state.value = controller.onCardDisengaged(title.id)
        }
    }

    fun onCardHover(title: TitleSummary, hovered: Boolean) {
        if (hovered) {
            engagedCardId = title.id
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
        _state.value = controller.onDismiss()
    }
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
    LaunchedEffect(hoverSource, title.id, title.type) {
        hoverSource.interactions.collect { interaction ->
            when (interaction) {
                is HoverInteraction.Enter -> host.onCardHover(title, true)
                is HoverInteraction.Exit -> host.onCardHover(title, false)
            }
        }
    }
    return this
        .onFocusChanged { host.onCardFocus(title, it.hasFocus) }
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
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val state by host.state.collectAsState()

    LaunchedEffect(state) {
        when (val s = state) {
            is CardPreviewState.Pending -> {
                val wait = (s.openAtMs - clock()).coerceIn(0L, CardPreviewTimings.OPEN_DELAY_MS)
                if (wait > 0L) delay(wait)
                host.tick(maxOf(clock(), s.openAtMs))
            }
            is CardPreviewState.Visible -> {
                if (!s.trailerActive && s.trailerKey != null && host.trailerAllowed) {
                    val wait = (s.trailerAtMs - clock()).coerceIn(0L, CardPreviewTimings.TRAILER_DELAY_MS)
                    if (wait > 0L) delay(wait)
                    host.tick(maxOf(clock(), s.trailerAtMs))
                }
            }
            CardPreviewState.Hidden -> Unit
        }
    }

    val visibleTitle = (state as? CardPreviewState.Visible)?.title
    LaunchedEffect(visibleTitle?.id, visibleTitle?.type) {
        val title = visibleTitle ?: return@LaunchedEffect
        val detail = runCatching { graph.catalog.detail(title.type, title.id) }.getOrNull() ?: return@LaunchedEffect
        host.onDetailLoaded(detail, Strings.current.code)
    }

    val visible = state as? CardPreviewState.Visible ?: return
    CardPreview(
        state = visible,
        onOpen = onOpen,
        onPlayTrailer = { key -> onPlayTrailer(visible, key) },
        onDismiss = host::dismiss,
        onHoverChange = host::onPreviewHover,
        modifier = Modifier
            .align(Alignment.TopCenter)
            .padding(top = metrics.topbarHeight + 16.dp, start = metrics.gutter, end = metrics.gutter),
    )
}
