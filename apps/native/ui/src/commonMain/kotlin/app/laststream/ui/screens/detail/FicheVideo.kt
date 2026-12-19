package app.laststream.ui.screens.detail

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import app.laststream.core.repo.AuthState
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.Trailer
import app.laststream.core.model.TrailerPlan
import app.laststream.player.AmbientSource
import app.laststream.player.AmbientStatus
import app.laststream.player.AmbientVideo
import app.laststream.player.ambientSupported
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.settings.rememberAppPreferences
import app.laststream.ui.screens.trailer.TrailerHealth
import kotlinx.coroutines.delay

/**
 * Règles de l'aperçu vidéo de la fiche (heroVideo.ts, trailerPlay.ts, playback.ts `textFade`). Logique pure, testée.
 */
object FicheVideoRules {
    /** Fiche affichée depuis ce délai sans bouger : la bande-annonce démarre (`FICHE_IDLE_MS`). */
    const val IDLE_MS = 3000L

    /** Lecture effective depuis ce délai sans activité : les textes s'estompent (`FADE_AFTER_MS`). */
    const val QUIET_AFTER_MS = 4000L

    /** Fondu de la vidéo (`.f-video { transition: opacity 1.4s ease }`). */
    const val FADE_MS = 1400

    /** Fondu avant le lecteur, quand la bande-annonce enchaîne sur la lecture (`HANDOFF_MS`). */
    const val HANDOFF_MS = 600L

    /**
     * Aperçu permis : réglage « Bandes-annonces en fond » actif, pas de mouvement réduit, et pas de mode économie —
     * sauf le mode automatique d'une TV (box Android TV), où la fiche garde sa bande-annonce comme sur le web.
     */
    fun enabled(ambient: Boolean, lite: Boolean, tvAutoLite: Boolean, reducedMotion: Boolean): Boolean =
        ambient && !reducedMotion && (!lite || tvAutoLite)

    /** « Lancer automatiquement après la bande-annonce » : vide = défaut du profil (coupé pour un enfant). */
    fun autoPlay(setting: String, kid: Boolean): Boolean = setting.ifEmpty { if (kid) "0" else "1" } == "1"

    /** Source d'une candidate : fichier direct, sinon YouTube ; [loop] faux quand la lecture doit suivre. */
    fun source(t: Trailer, loop: Boolean): AmbientSource =
        t.directUrl?.let { AmbientSource.Direct(it, loop) } ?: AmbientSource.YouTube(t.key, loop = loop)

    /** Aperçu en vue : le haut de la fiche est encore visible (seuil de 20 % de l'observateur du web). */
    fun inView(scrollPx: Int, screenPx: Float): Boolean = scrollPx < screenPx * 0.8f
}

/**
 * Aperçu muet derrière la fiche : démarre après 3 s, apparaît en fondu une fois la lecture lancée, passe à la candidate
 * suivante si la vidéo est refusée ; avec l'enchaînement, sa fin lance la lecture (sauf interaction entre-temps).
 */
@Stable
internal class FicheVideo(private val trailers: List<Trailer>, val autoPlay: Boolean) {
    var index by mutableIntStateOf(0)
        private set
    var mounted by mutableStateOf(false)
    var visible by mutableStateOf(false)
        private set
    var muted by mutableStateOf(true)
    var quiet by mutableStateOf(false)
        private set
    var cancelled by mutableStateOf(false)
        private set

    /** Remonte la vidéo après une fin sans enchaînement (elle reboucle). */
    var generation by mutableIntStateOf(0)
        private set
    private var activity by mutableIntStateOf(0)

    val current: Trailer? get() = trailers.getOrNull(index)

    /** Touche, clic, défilement : textes revenus, enchaînement annulé. */
    fun interact() {
        stir()
        cancelled = true
    }

    /** Souris qui bouge : textes revenus seulement. */
    fun stir() {
        activity++
        quiet = false
    }

    val activityTick: Int get() = activity

    fun onStatus(s: AmbientStatus, onHandoff: () -> Unit) {
        when (s) {
            AmbientStatus.Playing -> visible = true
            AmbientStatus.Failed -> {
                visible = false
                index++
            }
            AmbientStatus.Ended -> if (autoPlay && !cancelled) onHandoff() else generation++
            AmbientStatus.Loading -> Unit
        }
    }

    fun quietNow(on: Boolean) {
        quiet = on
    }

    companion object {
        fun candidates(trailers: List<Trailer>, fallbackKey: String?, failed: Set<String>): List<Trailer> =
            TrailerPlan.candidates(trailers, fallbackKey, failed).filter { ambientSupported(FicheVideoRules.source(it, true)) }
    }
}

/** Estompe des textes de la fiche pendant la bande-annonce (0 : visibles, 1 : estompés). */
internal val LocalFicheQuiet = staticCompositionLocalOf<State<Float>> { mutableStateOf(0f) }

@Composable
internal fun rememberFicheQuiet(video: FicheVideo?): State<Float> =
    // Sur téléphone, la fiche ne s'estompe pas (`@media (min-width: 641px)`).
    animateFloatAsState(if (video?.quiet == true && !Ls.metrics.isMobile) 1f else 0f, LsMotion.tween(400, LsEasing.Quiet, reduced = Ls.perf.reducedMotion), label = "ficheQuiet")

/** Vidéo d'ambiance posée sur le fond de la fiche (`.f-video`). [playing] : fiche en vue, rien par-dessus. */
@Composable
internal fun BoxScope.FicheVideoLayer(video: FicheVideo, playing: Boolean, onHandoff: () -> Unit) {
    val t = video.current ?: return
    LaunchedEffect(video) {
        delay(FicheVideoRules.IDLE_MS)
        video.mounted = true
    }
    // Lecture effective sans activité depuis 4 s : textes estompés (les revoilà au moindre geste).
    LaunchedEffect(video.visible, video.activityTick) {
        if (!video.visible) return@LaunchedEffect
        delay(FicheVideoRules.QUIET_AFTER_MS)
        video.quietNow(true)
    }
    if (!video.mounted) return
    val alpha by animateFloatAsState(if (video.visible) 1f else 0f, LsMotion.tween(FicheVideoRules.FADE_MS, LsEasing.Ease), label = "ficheVideo")
    val source = remember(t, video.autoPlay) { FicheVideoRules.source(t, loop = !video.autoPlay) }
    Box(Modifier.matchParentSize().graphicsLayer { this.alpha = alpha }) {
        key(video.index, video.generation) {
            AmbientVideo(source, playing, video.muted, { video.onStatus(it, onHandoff) }, Modifier.fillMaxSize())
        }
    }
}

/**
 * Médias de la fiche partagés entre le fond (vidéo d'ambiance) et les boutons (bande-annonce, lecture) : la vidéo se
 * met en pause pendant la bande-annonce en grand, et sa fin peut lancer la lecture ([handoff]).
 */
@Stable
internal class FicheMedia(val video: FicheVideo?) {
    var handoff: () -> Unit = {}
    var trailerOpen by mutableStateOf(false)
}

internal val LocalFicheMedia = staticCompositionLocalOf { FicheMedia(null) }

/** Médias de la fiche [detail] (null pendant le chargement) selon les réglages de l'appareil et du profil. */
@Composable
internal fun rememberFicheMedia(detail: TitleDetail?): FicheMedia {
    val prefs = rememberAppPreferences()
    val perf = Ls.perf
    val graph = LocalAppGraph.current
    val kid = (graph.auth.state.value as? AuthState.SignedIn)?.profile?.kid == true
    val o = prefs.options
    val on = FicheVideoRules.enabled(o.ambient.on, perf.lite, Ls.metrics.isTv && o.perfMode.value == "auto", perf.reducedMotion)
    return remember(detail, on) {
        val list = if (detail != null && on) FicheVideo.candidates(detail.trailers, detail.trailerYoutubeKey, TrailerHealth.failed()) else emptyList()
        FicheMedia(list.takeIf { it.isNotEmpty() }?.let { FicheVideo(it, FicheVideoRules.autoPlay(o.trailerAutoplay.value, kid)) })
    }
}

/** Touche, clic, molette, toucher : la fiche reprend la main (textes revenus, enchaînement sur la lecture annulé). */
internal fun Modifier.ficheActivity(media: FicheMedia): Modifier {
    val video = media.video ?: return this
    return onPreviewKeyEvent {
        video.interact()
        false
    }.pointerInput(video) {
        awaitPointerEventScope {
            while (true) {
                val e = awaitPointerEvent(PointerEventPass.Initial)
                if (e.type == PointerEventType.Press || e.type == PointerEventType.Scroll) video.interact() else if (e.type == PointerEventType.Move) video.stir()
            }
        }
    }
}
