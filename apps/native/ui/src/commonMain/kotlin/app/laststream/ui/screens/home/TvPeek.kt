package app.laststream.ui.screens.home

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerPlan
import app.laststream.player.AmbientSource
import app.laststream.player.AmbientStatus
import app.laststream.player.AmbientVideo
import app.laststream.player.ambientSupported
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsText
import app.laststream.ui.design.TitleLogo
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.browse.formatScore
import app.laststream.ui.screens.trailer.TrailerHealth
import kotlinx.coroutines.delay

/**
 * Aperçu façon Netflix en mode TV (ui/tvPeek.ts, maquette « B · Le fond devient l'aperçu ») : focus arrêté 1 s sur une
 * vignette, le haut de l'écran, au-dessus de sa rangée, montre l'image du titre (qui se pose en douceur), son logo ou son
 * titre, sa note, son année et son résumé ; la bande-annonce (extrait de 20 à 50 s, muet) se charge ensuite, cachée sous
 * l'image, et n'apparaît qu'une fois lancée, si les aperçus vidéo sont permis sur l'appareil. Focus hors des vignettes,
 * OK, Retour : il se ferme. Logique de temps pure dans [TvPeekRules].
 */
object TvPeekRules {
    /** Focus immobile sur une vignette pendant ce délai : l'aperçu s'ouvre (`PEEK_OPEN_MS`). */
    const val OPEN_MS = 1000L

    /** Aperçu ouvert, titre voisin : le contenu suit après ce délai (`PEEK_SWAP_MS`). */
    const val SWAP_MS = 350L

    /** L'image d'abord ; la bande-annonce se charge ensuite (`PEEK_TRAILER_MS`). */
    const val TRAILER_MS = 500L

    /** Extrait rejoué : de 20 à 50 s, après les logos des studios (`CLIP_START`). */
    const val CLIP_START = 20
    const val CLIP_END = 50

    /** En dessous, pas la place pour un aperçu lisible (`MIN_STAGE`) ; scène courte : sans résumé (`SHORT_STAGE`). */
    val MIN_STAGE: Dp = 220.dp
    val SHORT_STAGE: Dp = 380.dp

    /** Place du titre de rangée au-dessus des vignettes : la scène s'arrête au-dessus. */
    val ROW_HEAD: Dp = 52.dp

    /** Hauteur de la scène au-dessus d'une vignette dont le haut est à [cardTop], null si elle serait trop basse. */
    fun stageHeight(cardTop: Dp): Dp? = (cardTop - ROW_HEAD).takeIf { it >= MIN_STAGE }

    /** Vidéo dans l'aperçu : réglage « Aperçus vidéo sur l'accueil » et bandes-annonces en fond permis. */
    fun videoOn(peekVideo: Boolean, ambient: Boolean, reducedMotion: Boolean): Boolean = peekVideo && ambient && !reducedMotion
}

/** Vignette focalisée : son titre et la position actuelle de son haut (lue à l'ouverture, après le défilement). */
class PeekTarget(val title: TitleSummary, val top: () -> Dp)

/** Vignette focalisée et titre affiché par l'aperçu. */
@Stable
class TvPeekState {
    /** Vignette focalisée, en attente d'ouverture. */
    var pending by mutableStateOf<PeekTarget?>(null)
        private set

    /** Titre affiché et hauteur de la scène. */
    var shown by mutableStateOf<Pair<TitleSummary, Dp>?>(null)
        private set

    fun focus(t: TitleSummary, top: () -> Dp) {
        pending = PeekTarget(t, top)
    }

    fun blur(t: TitleSummary) {
        if (pending?.title == t) pending = null
    }

    fun close() {
        pending = null
        shown = null
    }

    /**
     * Ouvre l'aperçu de [p] au-dessus de sa vignette, mesurée maintenant : le focus arrive avant que la rangée ait fini
     * de défiler jusqu'à lui. Pas la place au-dessus : fermé.
     */
    internal fun open(p: PeekTarget?) {
        shown = p?.let { x -> TvPeekRules.stageHeight(x.top())?.let { x.title to it } }
    }
}

/** Fourni par l'accueil en mode TV seulement : ailleurs, les vignettes n'ouvrent pas d'aperçu. */
val LocalTvPeek = staticCompositionLocalOf<TvPeekState?> { null }

/** Vignette d'une rangée qui ouvre l'aperçu quand le focus s'y arrête. */
@Composable
fun Modifier.tvPeekSource(t: TitleSummary): Modifier {
    val peek = LocalTvPeek.current ?: return this
    val density = LocalDensity.current
    val top = remember { floatArrayOf(0f) }
    return onGloballyPositioned { top[0] = it.positionInRoot().y }
        .onFocusChanged { f -> if (f.isFocused) peek.focus(t) { with(density) { top[0].toDp() } } else peek.blur(t) }
}

/**
 * Scène de l'aperçu, posée en haut de l'accueil. Ouverture après 1 s de focus immobile, voisin suivi après 350 ms,
 * fermeture dès que le focus quitte les vignettes. [videoOn] : la bande-annonce peut jouer.
 */
@Composable
fun TvPeekStage(peek: TvPeekState, videoOn: Boolean) {
    val pending = peek.pending
    LaunchedEffect(pending) {
        if (pending == null) {
            delay(60) // le focus passe d'une vignette à l'autre : on attend le suivant avant de fermer
            peek.open(null)
            return@LaunchedEffect
        }
        delay(if (peek.shown != null) TvPeekRules.SWAP_MS else TvPeekRules.OPEN_MS)
        peek.open(pending)
    }
    val shown = peek.shown
    val alpha by animateFloatAsState(if (shown != null) 1f else 0f, LsMotion.tween(if (shown != null) 380 else LsDurations.MED, LsEasing.Ease), label = "peek")
    val rise by animateFloatAsState(if (shown != null) 0f else 1f, LsMotion.tween(320, LsEasing.Out), label = "peekRise")
    val last = remember { mutableStateOf(shown) }
    if (shown != null) last.value = shown
    val (title, h) = last.value ?: return
    if (alpha <= 0f && shown == null) return
    Box(
        Modifier.fillMaxWidth().height(h).graphicsLayer {
            this.alpha = alpha
            translationY = -14.dp.toPx() * rise
        },
    ) {
        key(title.type, title.id) { PeekLayers(title, h, videoOn) }
    }
}

@Composable
private fun PeekLayers(title: TitleSummary, h: Dp, videoOn: Boolean) {
    val colors = Ls.colors
    val lite = Ls.perf.lite
    val reduced = Ls.perf.reducedMotion
    Box(Modifier.fillMaxSize().background(colors.bg.copy(alpha = 0.96f))) {
        // Image qui se pose (léger recul, 1,4 s) ; box Android TV : lent Ken Burns à la place de la vidéo.
        val settle = remember { Animatable(1.06f) }
        LaunchedEffect(Unit) { settle.animateTo(1f, LsMotion.tween(LsDurations.PEEK_SETTLE, LsEasing.Out, reduced = reduced)) }
        val burns = if (lite && !Ls.perf.reducedMotion) {
            rememberInfiniteTransition(label = "kenBurns").animateFloat(0f, 1f, infiniteRepeatable(tween(14_000, easing = LsEasing.EaseInOut), RepeatMode.Reverse), label = "kb")
        } else null
        LsImage(
            title.backdropUrl ?: title.posterUrl, null,
            Modifier.matchParentSize().graphicsLayer {
                val k = burns?.value ?: 0f
                val s = settle.value * (1f + 0.08f * k)
                scaleX = s
                scaleY = s
                translationX = -0.015f * size.width * k
                translationY = -0.01f * size.height * k
            },
            alignment = androidx.compose.ui.BiasAlignment(0f, -0.5f),
        )
        if (videoOn) PeekVideo(title)
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(0f to colors.bg.copy(alpha = 0.96f), 0.3f to colors.bg.copy(alpha = 0.78f), 0.62f to colors.bg.copy(alpha = 0f))))
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.76f to colors.bg.copy(alpha = 0f), 0.9f to colors.bg.copy(alpha = 0.72f), 1f to colors.bg)))
        PeekInfo(title, h)
    }
}

/** Bande-annonce de l'aperçu : cachée sous l'image tant qu'elle ne joue pas, puis en fondu (0,8 s). */
@Composable
private fun PeekVideo(title: TitleSummary) {
    val graph = LocalAppGraph.current
    val trailer by produceState<AmbientSource?>(null, title) {
        delay(TvPeekRules.TRAILER_MS)
        val d = runCatching { graph.catalog.detail(title.type, title.id) }.getOrNull() ?: return@produceState
        val t = TrailerPlan.candidates(d.trailers, d.trailerYoutubeKey, TrailerHealth.failed()).firstOrNull() ?: return@produceState
        val src = t.directUrl?.let { AmbientSource.Direct(it, loop = false) }
            ?: AmbientSource.YouTube(t.key, TvPeekRules.CLIP_START, TvPeekRules.CLIP_END, loop = false)
        value = src.takeIf { ambientSupported(it) }
    }
    val src = trailer ?: return
    var on by remember(src) { mutableStateOf(false) }
    val a by animateFloatAsState(if (on) 1f else 0f, LsMotion.tween(800, LsEasing.Ease), label = "peekVideo")
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = a }) {
        AmbientVideo(src, playing = true, muted = true, onStatus = { s -> on = s == AmbientStatus.Playing || (on && s != AmbientStatus.Failed) }, modifier = Modifier.fillMaxSize())
    }
}

/** Textes de l'aperçu (`.tp-info`) : ils montent un à un (0,55 s, décalés de 70 ms). */
@Composable
private fun PeekInfo(title: TitleSummary, h: Dp) {
    val metrics = Ls.metrics
    Column(
        Modifier.padding(start = metrics.gutter, end = metrics.gutter).widthIn(max = 760.dp).fillMaxWidth(0.44f)
            .padding(top = h * 0.12f).padding(bottom = h * 0.11f),
        verticalArrangement = Arrangement.spacedBy((h.value * 0.016f).coerceAtLeast(6f).dp),
    ) {
        Rise(0) {
            if (title.logoUrl != null) TitleLogo(title.logoUrl, title.title, maxHeight = minOf(h * 0.22f, 110.dp), maxWidth = 460.dp)
            else LsText(title.title, style = Ls.type.heroTitle.copy(fontSize = androidx.compose.ui.unit.TextUnit(minOf(48f, h.value * 0.1f), androidx.compose.ui.unit.TextUnitType.Sp)), maxLines = 2)
        }
        val meta = listOfNotNull(title.rating?.takeIf { it > 0 }?.let { "★ " + formatScore(it) }, title.year?.toString()).joinToString("  ·  ")
        if (meta.isNotEmpty()) Rise(1) { LsText(meta, style = Ls.type.meta, color = Ls.colors.textHi, maxLines = 1) }
        val ov = title.overview
        if (!ov.isNullOrBlank() && h >= TvPeekRules.SHORT_STAGE) Rise(2) { LsText(ov, style = Ls.type.body15, color = Ls.colors.soft, maxLines = 3) }
    }
}

@Composable
private fun Rise(i: Int, content: @Composable () -> Unit) {
    val k = remember { Animatable(0f) }
    val reduced = Ls.perf.reducedMotion
    LaunchedEffect(Unit) { k.animateTo(1f, LsMotion.tween(550, LsEasing.Out, delay = 70 * i, reduced = reduced)) }
    Box(Modifier.graphicsLayer { alpha = k.value; translationY = (1f - k.value) * 14.dp.toPx() }) { content() }
}
