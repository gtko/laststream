package app.laststream.ui.design

import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween

/**
 * Courbes du web (styles/motion.css, `cubic-bezier` → [CubicBezierEasing]). Règle du web reprise ici : on n'anime que
 * transform et opacity (graphicsLayer), durées courtes (90 à 420 ms).
 */
object LsEasing {
    /** `--m-ease-out` : emphasized decelerate, ce qui arrive. */
    val Out: Easing = CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)

    /** `--m-ease` : standard (zoom des cartes, glissement des rangées, boutons). */
    val Standard: Easing = CubicBezierEasing(0.2f, 0f, 0f, 1f)

    /** `ease` du CSS (fondus de la une, voile du rail). */
    val Ease: Easing = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)

    /** `ease-in-out` du CSS (reflet des squelettes). */
    val EaseInOut: Easing = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)

    /** `ease-out` du CSS. */
    val EaseOutCss: Easing = CubicBezierEasing(0f, 0f, 0.58f, 1f)

    /** Fiche « au calme » (bande-annonce) : `cubic-bezier(0.22, 1, 0.36, 1)`. */
    val Quiet: Easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

    /** Onglets et curseur de note en TV : `cubic-bezier(0.2, 0.8, 0.2, 1)`. */
    val Snappy: Easing = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

    val Linear: Easing = LinearEasing
}

/** Durées du web, en millisecondes. */
object LsDurations {
    const val FAST = 160 // --m-fast
    const val MED = 280 // --m-med
    const val SLOW = 420 // --m-slow
    const val TV_CARD = 200 // zoom des cartes en TV
    const val TV_ROW = 220 // glissement translate3d des rangées TV (remote/glide.ts)
    const val RAIL = 220 // panneau et voile du rail
    const val RAIL_LABEL = 180 // libellés du rail
    const val HOVER = 200 // liserés, fonds au survol (transition 0.2s)
    const val BUTTON_LIFT = 150 // .btn:hover translateY(-1px)
    const val META = 200 // .t-meta au survol
    const val CONT_PLAY = 180 // ▶ central de « Reprendre »
    const val HERO_SLIDE = 900 // fondu entre deux diapositives de la une
    const val HERO_QUIET = 600 // textes de la une pendant la bande-annonce
    const val IMG_FADE = 420 // img.m-img
    const val IMG_ZOOM = 600 // image de l'affiche au survol
    const val SHIMMER = 1400 // reflet des squelettes
    const val TOAST = 280 // notification (transition --m-med, courbe --m-ease-out)
    const val POP = 200 // menus
    const val MODAL_FADE = 200 // voile des modales
    const val MODAL_ZOOM = 280 // modale qui arrive
    const val ROW_ITEM_FIRST_DELAY = 40 // apparition en cascade des affiches d'une rangée
    const val ROW_ITEM_STEP = 35
    const val ROW_ITEMS_ANIMATED = 8
    const val PEEK_SETTLE = 1400 // image de l'aperçu TV qui se pose (tp-settle)
}

/** Raccourcis de spécifications d'animation, avec coupure « mouvement réduit » (snap). */
object LsMotion {
    fun <T> tween(ms: Int, easing: Easing = LsEasing.Standard, delay: Int = 0, reduced: Boolean = false): FiniteAnimationSpec<T> =
        if (reduced) snap() else androidx.compose.animation.core.tween(ms, delay, easing)

    /**
     * Ressort amorti de remote/glide.ts (OMEGA = 13 rad/s, amortissement critique) : la cible est atteinte en ~0,4 s
     * sans dépassement. Raideur = OMEGA².
     */
    fun <T> glide(reduced: Boolean = false): FiniteAnimationSpec<T> =
        if (reduced) snap() else spring(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = 169f)

    /** Glissement d'une rangée : translate de 220 ms en TV, ressort ailleurs. */
    fun <T> rowGlide(tv: Boolean, reduced: Boolean = false): FiniteAnimationSpec<T> =
        if (tv) tween(LsDurations.TV_ROW, LsEasing.Standard, reduced = reduced) else glide(reduced)

    /** Zoom d'une carte au focus ou au survol. */
    fun <T> cardZoom(tv: Boolean, reduced: Boolean = false): FiniteAnimationSpec<T> =
        tween(if (tv) LsDurations.TV_CARD else LsDurations.MED, LsEasing.Standard, reduced = reduced)
}
