package app.laststream.ui.screens.detail

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TrailerText
import app.laststream.ui.design.ArtMorph
import app.laststream.ui.design.ArtOpener
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMorph
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.MorphLayer
import app.laststream.ui.design.artMorphTarget
import app.laststream.ui.design.morphLayer
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalNavigator
import kotlinx.coroutines.delay

/**
 * Transition partagée de la fiche (ui.design/ArtMorph.kt) : vignette d'origine, fiche qui vient d'en être ouverte
 * ([entering]), retour animé possible ([leaving], fiche pas trop défilée).
 */
internal class FicheMorph(val opener: ArtOpener?, val entering: Boolean, val leaving: Boolean) {
    /** Couche posée sur l'image pendant le passage (voile, texte, bouton Retour). */
    @Composable
    fun Modifier.layer(layer: MorphLayer): Modifier = morphLayer(layer, entering, leaving)

    companion object {
        val None = FicheMorph(null, entering = false, leaving = false)

        /** Retour animé : la fiche n'a pas défilé au-delà de 60 % de la hauteur de l'écran (viewMorph.ts). */
        fun canReturn(scrollPx: Int, screenPx: Float): Boolean = scrollPx < screenPx * LsMorph.BACK_SCROLL_FRACTION
    }
}

internal val LocalFicheMorph = staticCompositionLocalOf { FicheMorph.None }

/**
 * Vignette qui ouvre cette fiche, réclamée à sa création et gardée avec l'état de la page (le retour, même après le
 * lecteur, revient vers elle) ; l'arrivée animée ne vaut que pour la première apparition.
 */
@Composable
internal fun rememberFicheMorph(scroll: ScrollState, screenPx: Float): FicheMorph {
    val saved = rememberSaveable { ArtMorph.claim()?.encode().orEmpty() }
    val opener = remember(saved) { ArtOpener.decode(saved) }
    var entered by rememberSaveable { mutableStateOf(opener == null) }
    LaunchedEffect(Unit) {
        delay(LsMorph.ART_MS + 120L)
        entered = true
    }
    if (opener == null) return FicheMorph.None
    return FicheMorph(opener, entering = !entered, leaving = FicheMorph.canReturn(scroll.value, screenPx))
}

/**
 * Fond de la fiche (`.f-bg`) : plein écran et fixe en mise en page large, en haut de page et défilant sur téléphone.
 * Il prolonge l'image de la vignette d'origine (même clé partagée) ; tant que le fond n'est pas chargé, l'affiche de la
 * vignette reste dessous. [video] : aperçu muet posé sur l'image (heroVideo.ts), en fondu.
 */
@Composable
internal fun FicheBg(url: String?, morph: FicheMorph, scroll: ScrollState, h: Dp, video: @Composable BoxScope.() -> Unit = {}) {
    val mobile = Ls.metrics.isMobile
    val base = if (mobile) {
        Modifier.fillMaxWidth().height(h * 0.58f).graphicsLayer { translationY = -scroll.value.toFloat() }
    } else Modifier.fillMaxSize()
    Box(base.artMorphTarget(morph.opener, morph.leaving)) {
        val under = morph.opener?.image
        if (under != null) LsImage(under, null, Modifier.matchParentSize())
        LsImage(url, null, Modifier.matchParentSize(), alignment = BiasAlignment(0f, -0.6f), background = under == null)
        video()
    }
}

/** Voile de la fiche (`.f-scrim`) : dégradés qui rendent le texte lisible sur l'image. */
@Composable
private fun FicheScrim(modifier: Modifier) {
    val bg = Ls.colors.bg
    val morph = LocalFicheMorph.current
    Box(with(morph) { modifier.layer(MorphLayer.Scrim) }) {
        if (Ls.metrics.isMobile) {
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to bg.copy(alpha = 0.55f), 0.22f to bg.copy(alpha = 0f), 0.25f to bg.copy(alpha = 0f), 0.62f to bg.copy(alpha = 0.55f), 1f to bg)))
        } else {
            Box(Modifier.matchParentSize().background(Brush.horizontalGradient(0f to bg, 0.28f to bg.copy(alpha = 0.78f), 0.62f to bg.copy(alpha = 0f))))
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.48f to bg.copy(alpha = 0f), 0.72f to bg.copy(alpha = 0.35f), 1f to bg.copy(alpha = 0.92f))))
        }
    }
}

/** Cadre commun : voile, page qui défile, bouton Retour (sauf en TV, où Retour est sur la télécommande). */
@Composable
internal fun DetailFrame(scroll: ScrollState, content: @Composable (Dp) -> Unit) {
    val metrics = Ls.metrics
    val nav = LocalNavigator.current
    val morph = LocalFicheMorph.current
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val h = maxHeight
        if (!metrics.isMobile) FicheScrim(Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
            if (metrics.isMobile) {
                Box(Modifier.fillMaxWidth()) {
                    FicheScrim(Modifier.fillMaxWidth().height(h * 0.58f))
                    Column { content(h) }
                }
            } else content(h)
        }
        if (!metrics.isTv) {
            LsRoundButton(
                LsIcons.Back, { nav.back() }, Strings.current.back,
                with(morph) { Modifier.layer(MorphLayer.Info) }.padding(start = metrics.gutter, top = if (metrics.isMobile) 12.dp else 22.dp),
            )
        }
        SoundButton(Modifier.align(Alignment.TopEnd).padding(end = metrics.gutter, top = if (metrics.isMobile) 12.dp else 22.dp))
    }
}

/** Son de la bande-annonce en fond (`[data-fsound]`) : visible une fois la vidéo lancée, atténué quand la fiche s'estompe. */
@Composable
private fun SoundButton(modifier: Modifier) {
    val video = LocalFicheMedia.current.video ?: return
    if (!video.visible) return
    val quiet = LocalFicheQuiet.current
    val text = TrailerText.current
    LsRoundButton(
        if (video.muted) LsIcons.Mute else LsIcons.Sound, { video.muted = !video.muted },
        if (video.muted) text.soundOn else text.soundOff, modifier.graphicsLayer { alpha = 1f - 0.4f * quiet.value },
        selected = !video.muted,
    )
}

/** Squelette pendant le chargement (`ficheSkeleton`). */
@Composable
internal fun DetailSkeleton() {
    val metrics = Ls.metrics
    val shimmer = rememberShimmer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val maxWidth = this.maxWidth
        Column(
            Modifier.fillMaxWidth().heightIn(min = 520.dp).padding(start = metrics.gutter, end = metrics.gutter, top = 160.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            LsSkeleton(Modifier.width(minOf(420.dp, maxWidth - metrics.gutter * 2)).height(72.dp), shimmer = shimmer)
            LsSkeleton(Modifier.width(260.dp).height(18.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(180.dp).height(18.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(minOf(560.dp, maxWidth - metrics.gutter * 2)).height(16.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(minOf(480.dp, maxWidth - metrics.gutter * 2)).height(16.dp), radius = 6.dp, shimmer = shimmer)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                LsSkeleton(Modifier.width(180.dp).height(56.dp), radius = 28.dp, shimmer = shimmer)
                LsSkeleton(Modifier.size(56.dp), radius = 28.dp, shimmer = shimmer)
                LsSkeleton(Modifier.size(56.dp), radius = 28.dp, shimmer = shimmer)
            }
        }
    }
}

@Composable
internal fun DetailError(onRetry: () -> Unit) {
    val nav = LocalNavigator.current
    val s = Strings.current
    Box(Modifier.fillMaxSize().background(Ls.colors.bg), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            LsText(tx("Cette fiche n’a pas pu être chargée.", "This title page could not be loaded."), style = Ls.type.meta, color = Ls.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val focus = remember { FocusRequester() }
                LsButton(s.retry, onRetry, focusRequester = focus)
                LsButton(s.back, { nav.back() }, kind = LsButtonKind.Ghost)
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            }
        }
    }
}
