package app.laststream.ui.design

import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.BoundsTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.random.Random
import kotlin.time.TimeSource

/*
 * Transition partagée affiche → fiche (apps/web/src/ui/viewMorph.ts, styles/motion.css « ls-art ») : l'image de la
 * vignette cliquée grandit jusqu'à devenir le fond de la fiche (position et taille interpolées, image recadrée en « cover »
 * pendant le passage du format affiche au format écran), le reste de l'écran se fond ; voile, texte et bouton Retour de la
 * fiche arrivent sur l'image en train de grandir. Au retour, le fond de la fiche rapetisse jusqu'à la vignette d'origine.
 *
 * Mise en œuvre : `SharedTransitionLayout` autour des pages de la coque ([LocalArtMorph]), `sharedBounds` sur l'image de
 * chaque vignette ([CardScope.cardArt]) et sur le fond de la fiche ([artMorphTarget]), sous la même clé. La clé est propre
 * à chaque vignette (identifiant gardé par l'état sauvegardé de la page) : seule la vignette ouverte participe, même si le
 * titre apparaît dans plusieurs rangées. Souris, toucher et télécommande passent tous par le clic de la carte, qui arme
 * l'ouverture ([ArtMorph.arm]) ; la fiche la réclame à sa création ([ArtMorph.claim]).
 */

/** Durées et décalages du web (styles/motion.css, transitions partagées). */
object LsMorph {
    /** `::view-transition-group(ls-art)` : 0,46 s, courbe standard. */
    const val ART_MS = 460

    /** Fondu croisé du reste de l'écran (`::view-transition-*(root)` : 0,28 s). */
    const val ROOT_MS = 280

    /** `m-vt-in 0.4s 0.08s` : voile de la fiche. */
    const val SCRIM_MS = 400
    const val SCRIM_DELAY = 80

    /** `m-vt-rise 0.38s 0.16s` : texte et barre du haut de la fiche, qui montent de 14 px. */
    const val INFO_MS = 380
    const val INFO_DELAY = 160
    val INFO_RISE: Dp = 14.dp

    /** `m-vt-out 0.18s ease-out` : couches de la fiche qui partent les premières au retour. */
    const val OUT_MS = 180

    /** Vignette cliquée il y a moins de ce délai : la fiche qui s'ouvre part d'elle (`CLICK_MS`). */
    const val CLICK_MS = 1200L

    /** Retour animé seulement si la fiche n'a pas défilé au-delà de cette part de l'écran (`innerHeight * 0.6`). */
    const val BACK_SCROLL_FRACTION = 0.6f

    /** Ordre des couches dans la surimpression pendant le passage : image, voile, texte et barre du haut. */
    const val Z_ART = 0f
    const val Z_SCRIM = 1f
    const val Z_INFO = 2f
}

/** Vignette qui a ouvert une fiche : identifiant de sa clé partagée et image affichée (fond provisoire de la fiche). */
data class ArtOpener(val id: Long, val image: String?) {
    /** Forme sauvegardable (`rememberSaveable`) : `id|image`. */
    fun encode(): String = "$id|${image.orEmpty()}"

    companion object {
        fun decode(s: String?): ArtOpener? {
            if (s.isNullOrEmpty()) return null
            val cut = s.indexOf('|')
            if (cut <= 0) return null
            val id = s.substring(0, cut).toLongOrNull() ?: return null
            return ArtOpener(id, s.substring(cut + 1).ifEmpty { null })
        }
    }
}

/**
 * Ouverture armée par un clic de vignette, réclamée par la fiche qui s'ouvre juste après. Logique pure (horloge
 * injectée), testée ; [ArtMorph] en est l'instance de l'app.
 */
class ArtMorphRegistry(private val clockMs: () -> Long) {
    private var armed: ArtOpener? = null
    private var at = 0L

    /** Clic sur une vignette (toutes les interactions : souris, toucher, OK de la télécommande, Entrée). */
    fun arm(id: Long, image: String?) {
        armed = ArtOpener(id, image)
        at = clockMs()
    }

    /** Ouverture armée depuis moins de [LsMorph.CLICK_MS], consommée (une seule fiche la prend), sinon null. */
    fun claim(): ArtOpener? {
        val a = armed ?: return null
        armed = null
        return a.takeIf { clockMs() - at < LsMorph.CLICK_MS }
    }
}

/** Registre de l'app (fil de l'interface seulement). */
object ArtMorph {
    private val start = TimeSource.Monotonic.markNow()
    val registry = ArtMorphRegistry { start.elapsedNow().inWholeMilliseconds }

    fun arm(id: Long, image: String?) = registry.arm(id, image)
    fun claim(): ArtOpener? = registry.claim()
}

/** Portées fournies par la coque à chaque page : la mise en page partagée et la visibilité animée de la page. */
class ArtMorphScopes(
    val shared: SharedTransitionScope,
    val visibility: AnimatedVisibilityScope,
    /** Transitions permises (pas de mouvement réduit). */
    val enabled: Boolean,
)

/** Null hors de la coque (galerie, tests d'un écran seul) : aucune transition partagée, rien ne change. */
val LocalArtMorph = staticCompositionLocalOf<ArtMorphScopes?> { null }

/** Clé partagée d'une vignette. */
fun artKey(id: Long): String = "ls-art:$id"

/** Identifiant de vignette gardé dans l'état sauvegardé de la page : le même au retour sur la page. */
@Composable
internal fun rememberArtId(): Long = rememberSaveable { Random.nextLong(1, Long.MAX_VALUE) }

/** Interpolation des bornes (`animation: 0.46s cubic-bezier(0.2, 0, 0, 1)`). */
private val ArtBounds = BoundsTransform { _, _ -> LsMotion.tween(LsMorph.ART_MS, LsEasing.Standard) }

/**
 * `sharedBounds` de l'image : contenus fondus l'un dans l'autre (affiche → fond, `view-transition-old/new`) pendant que
 * les bornes s'interpolent, contenu recadré en « cover » (`object-fit: cover`).
 */
@Composable
private fun Modifier.artBounds(scopes: ArtMorphScopes, id: Long, enabled: Boolean, clip: Shape): Modifier = with(scopes.shared) {
    val state = rememberSharedContentState(artKey(id), SharedContentConfig(enabled && scopes.enabled))
    this@artBounds.sharedBounds(
        state,
        scopes.visibility,
        enter = fadeIn(LsMotion.tween(LsMorph.ART_MS, LsEasing.Standard)),
        exit = fadeOut(LsMotion.tween(LsMorph.ART_MS, LsEasing.Standard)),
        boundsTransform = ArtBounds,
        resizeMode = SharedTransitionScope.ResizeMode.scaleToBounds(ContentScale.Crop, Alignment.Center),
        zIndexInOverlay = LsMorph.Z_ART,
        clipInOverlayDuringTransition = OverlayClip(clip),
    )
}

/** Image d'une vignette : participe à la transition sous sa clé propre (rien hors de la coque). */
@Composable
internal fun Modifier.artMorphSource(id: Long, radius: Dp): Modifier {
    val scopes = LocalArtMorph.current ?: return this
    return artBounds(scopes, id, enabled = true, clip = RoundedCornerShape(radius))
}

/**
 * Fond de la fiche (`.f-bg`) ouverte depuis la vignette [opener] : il en part et y revient. [enabled] faux : pas de retour
 * animé (fiche défilée loin de son haut).
 */
@Composable
fun Modifier.artMorphTarget(opener: ArtOpener?, enabled: Boolean = true): Modifier {
    val scopes = LocalArtMorph.current ?: return this
    opener ?: return this
    return artBounds(scopes, opener.id, enabled, RectangleShape)
}

/** Couche de la fiche posée sur l'image pendant le passage : voile ([z] = [LsMorph.Z_SCRIM]) ou texte et barre du haut. */
enum class MorphLayer(val z: Float) { Scrim(LsMorph.Z_SCRIM), Info(LsMorph.Z_INFO) }

/**
 * Couche de la fiche pendant la transition partagée : peinte au-dessus de l'image qui grandit (elle se fond par-dessus
 * au lieu d'apparaître d'un coup à la fin), avec l'arrivée du web : voile en fondu (0,4 s après 80 ms), texte et barre qui
 * montent de 14 px (0,38 s après 160 ms) ; départ en 180 ms au retour. [entering] : la fiche vient d'être ouverte depuis
 * une vignette ; [leaving] : le retour vers la vignette est possible.
 */
@Composable
fun Modifier.morphLayer(layer: MorphLayer, entering: Boolean, leaving: Boolean): Modifier {
    val scopes = LocalArtMorph.current ?: return this
    if (!scopes.enabled || (!entering && !leaving)) return this
    val risePx = with(LocalDensity.current) { LsMorph.INFO_RISE.roundToPx() }
    val enter: EnterTransition = if (!entering) EnterTransition.None else when (layer) {
        MorphLayer.Scrim -> fadeIn(LsMotion.tween(LsMorph.SCRIM_MS, LsEasing.Standard, LsMorph.SCRIM_DELAY))
        MorphLayer.Info -> fadeIn(LsMotion.tween(LsMorph.INFO_MS, LsEasing.Out, LsMorph.INFO_DELAY)) +
            slideInVertically(LsMotion.tween(LsMorph.INFO_MS, LsEasing.Out, LsMorph.INFO_DELAY)) { risePx }
    }
    val exit: ExitTransition = if (leaving) fadeOut(LsMotion.tween(LsMorph.OUT_MS, LsEasing.EaseOutCss)) else ExitTransition.None
    return with(scopes.shared) {
        with(scopes.visibility) {
            this@morphLayer.renderInSharedTransitionScopeOverlay(zIndexInOverlay = layer.z).animateEnterExit(enter, exit)
        }
    }
}
