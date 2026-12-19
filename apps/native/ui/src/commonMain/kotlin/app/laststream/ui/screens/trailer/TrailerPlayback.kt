package app.laststream.ui.screens.trailer

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TrailerText
import app.laststream.core.model.Trailer
import app.laststream.core.model.TrailerPlan
import app.laststream.core.model.TrailerRoute
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.VideoSurface
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.isConfirm
import app.laststream.ui.design.onBackKey
import kotlinx.coroutines.delay

/** Vidéos refusées sur cet appareil pendant la session (data/trailerHealth.ts) : on passe à la suivante. */
object TrailerHealth {
    private val failed = mutableSetOf<String>()

    fun failed(): Set<String> = failed.toSet()

    fun mark(key: String) {
        failed += key
    }

    internal fun reset() = failed.clear()
}

/**
 * Bouton « Bande-annonce » d'une fiche (modal.ts `openTrailer`, trailerFallback.ts) : lecteur de l'app quand il peut
 * lire la vidéo (fichier direct, ou YouTube au bureau avec yt-dlp), sinon app ou site YouTube officiel. Une vidéo refusée
 * par le lecteur passe à la candidate suivante. [playing] : bande-annonce affichée dans le lecteur de l'app.
 */
@Stable
class TrailerPlayback internal constructor(
    private val trailers: List<Trailer>,
    private val fallbackKey: String?,
    private val opener: TrailerOpener,
    private val readsYoutube: () -> Boolean,
    private val onUnavailable: () -> Unit,
) {
    var playing by mutableStateOf<TrailerRoute.Native?>(null)
        private set

    val available: Boolean get() = candidates().isNotEmpty()

    private fun candidates() = TrailerPlan.candidates(trailers, fallbackKey, TrailerHealth.failed())

    /** Lance la meilleure candidate. */
    fun play() = start(TrailerPlan.route(candidates(), opener.device, readsYoutube()))

    private fun start(route: TrailerRoute) {
        when (route) {
            is TrailerRoute.Native -> playing = route
            is TrailerRoute.External -> if (!opener.open(route.targets)) onUnavailable()
            TrailerRoute.Unavailable -> onUnavailable()
        }
    }

    fun close() {
        playing = null
    }

    /** Le lecteur a refusé la vidéo : candidate suivante (ou l'app YouTube pour la même vidéo si elle était directe). */
    fun failed() {
        val cur = playing ?: return
        playing = null
        val t = cur.trailer
        if (t.directUrl != null && cur.url == t.directUrl) {
            // Fichier direct illisible : la même vidéo par YouTube.
            start(TrailerPlan.route(listOf(t.copy(directUrl = null)), opener.device, readsYoutube()))
            return
        }
        TrailerHealth.mark(t.key)
        val rest = candidates().filter { it.key != t.key }
        start(TrailerPlan.route(rest, opener.device, readsYoutube()))
    }
}

@Composable
fun rememberTrailerPlayback(trailers: List<Trailer>, fallbackKey: String?, onUnavailable: () -> Unit): TrailerPlayback {
    val opener = rememberTrailerOpener()
    val readsYoutube = LocalTrailerReadsYoutube.current
    val prep = LocalYoutubePrep.current
    val unavailable = rememberUpdatedState(onUnavailable)
    // Bureau : yt-dlp récupéré en fond dès l'ouverture de la fiche, prêt quand on clique sur « Bande-annonce ».
    LaunchedEffect(prep) { prep() }
    return remember(trailers, fallbackKey, opener, readsYoutube) {
        TrailerPlayback(trailers, fallbackKey, opener, readsYoutube) { unavailable.value() }
    }
}

/**
 * Lecteur de bande-annonce en plein écran (fenêtre vidéo du web) : image du lecteur de l'app, bouton Fermer, barre de
 * progression ; OK ou Espace : pause / lecture ; Retour : fermer. Fin de la vidéo : fermeture.
 */
@Composable
fun TrailerPlayer(playback: TrailerPlayback, title: String) {
    val route = playback.playing ?: return
    val factory = LocalTrailerEngineFactory.current
    val engine = remember(route) { factory() }
    val text = TrailerText.current
    DisposableEffect(engine) {
        engine.load(route.url, LoadOptions())
        onDispose { engine.release() }
    }
    LaunchedEffect(engine) {
        engine.events.collect { e ->
            when (e) {
                PlayerEvent.Ended -> playback.close()
                is PlayerEvent.Error -> playback.failed()
            }
        }
    }
    val state by engine.state.collectAsState()
    val close = remember { FocusRequester() }
    LaunchedEffect(engine) {
        repeat(10) {
            if (runCatching { close.requestFocus() }.isSuccess) return@LaunchedEffect
            delay(32)
        }
    }
    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .onBackKey { playback.close() }
            .onPreviewKeyEvent { e ->
                val toggle = e.isConfirm() || e.key == Key.Spacebar || e.key == Key.MediaPlayPause
                if (toggle && e.type == KeyEventType.KeyUp) engine.setPaused(!state.paused)
                toggle
            },
    ) {
        VideoSurface(engine, Modifier.fillMaxSize())
        Row(Modifier.fillMaxWidth().padding(Ls.metrics.gutter, 22.dp), verticalAlignment = Alignment.CenterVertically) {
            LsRoundButton(LsIcons.Close, { playback.close() }, text.close, focusRequester = close)
            LsText(text.title(title), Modifier.padding(start = 16.dp), style = Ls.type.rowTitle, maxLines = 1)
        }
        val d = state.durationSec
        if (d > 0) {
            LsProgressBar((state.positionSec / d).toFloat().coerceIn(0f, 1f), Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(Ls.metrics.gutter, 28.dp), rounded = true)
        }
    }
}
