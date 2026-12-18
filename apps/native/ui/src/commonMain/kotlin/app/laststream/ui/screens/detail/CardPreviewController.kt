package app.laststream.ui.screens.detail

import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary

/** Délais de l'aperçu de carte, alignés sur `apps/web/src/ui/tvPeek.ts`. */
object CardPreviewTimings {
    const val OPEN_DELAY_MS = 1000L
    const val SWAP_DELAY_MS = 350L
    const val TRAILER_DELAY_MS = 500L
    const val CLIP_START_SEC = 20.0
}

/** Règle d'autorisation de l'aperçu enrichi selon les préférences et le mode économie. */
object CardPreviewPolicy {
    fun isAllowed(
        peekVideoOn: Boolean,
        trailerAutoplay: String,
        liteMode: Boolean,
        reducedMotion: Boolean,
        kidProfile: Boolean = false,
    ): Boolean {
        if (liteMode || reducedMotion) return false
        if (trailerAutoplay == "0") return false
        if (trailerAutoplay.isEmpty() && kidProfile) return false
        return peekVideoOn || trailerAutoplay == "1"
    }

    /**
     * Autorisation de l'extrait vidéo dans l'aperçu (parité `device.ts` `peekVideoOn` + `trailerPlay.ts`) :
     * actif par défaut sur bureau si `ambient` est activé (sauf profil enfant ou `trailerAutoplay=0`),
     * désactivé par défaut en mode allégé (`liteMode`) sauf si `peekVideo` est activé.
     */
    fun isTrailerAllowed(
        peekVideoOn: Boolean,
        ambientOn: Boolean,
        trailerAutoplay: String,
        liteMode: Boolean,
        reducedMotion: Boolean,
        kidProfile: Boolean = false,
    ): Boolean {
        if (reducedMotion || !ambientOn || trailerAutoplay == "0") return false
        if (trailerAutoplay.isEmpty() && kidProfile) return false
        return if (liteMode) peekVideoOn else true
    }
}

/** États de la machine d'aperçu de carte (focus prolongé TV ou survol prolongé Desktop). */
sealed interface CardPreviewState {
    data object Hidden : CardPreviewState

    data class Pending(
        val title: TitleSummary,
        val openAtMs: Long,
        val previous: Visible? = null,
    ) : CardPreviewState

    data class Visible(
        val title: TitleSummary,
        val detail: TitleDetail? = null,
        val trailerKey: String? = null,
        val trailerActive: Boolean = false,
        val trailerAtMs: Long = 0L,
    ) : CardPreviewState
}

/**
 * Contrôleur pur (testable sans Compose ni horloge système) gérant le délai d'ouverture, le basculement rapide vers une
 * carte voisine, l'enrichissement par le détail TMDB, le démarrage différé de l'extrait et l'annulation immédiate.
 */
class CardPreviewController {
    var state: CardPreviewState = CardPreviewState.Hidden
        private set

    fun onCardEngaged(title: TitleSummary, nowMs: Long, allowed: Boolean): CardPreviewState {
        if (!allowed) {
            state = CardPreviewState.Hidden
            return state
        }
        val current = state
        if (current is CardPreviewState.Visible && sameTitle(current.title, title)) return current
        if (current is CardPreviewState.Pending && sameTitle(current.title, title)) return current
        val prev = when (current) {
            is CardPreviewState.Visible -> current
            is CardPreviewState.Pending -> current.previous
            CardPreviewState.Hidden -> null
        }
        val delay = if (prev != null) CardPreviewTimings.SWAP_DELAY_MS else CardPreviewTimings.OPEN_DELAY_MS
        state = CardPreviewState.Pending(title, nowMs + delay, previous = prev)
        return state
    }

    fun onCardDisengaged(titleId: String? = null): CardPreviewState {
        val current = state
        val matches = when {
            titleId == null -> true
            current is CardPreviewState.Pending -> current.title.id == titleId
            current is CardPreviewState.Visible -> current.title.id == titleId
            else -> false
        }
        if (matches) state = CardPreviewState.Hidden
        return state
    }

    fun onTick(nowMs: Long): CardPreviewState {
        val current = state
        state = when {
            current is CardPreviewState.Pending && nowMs >= current.openAtMs ->
                CardPreviewState.Visible(
                    title = current.title,
                    trailerAtMs = nowMs + CardPreviewTimings.TRAILER_DELAY_MS,
                )
            current is CardPreviewState.Visible &&
                !current.trailerActive &&
                current.trailerKey != null &&
                nowMs >= current.trailerAtMs ->
                current.copy(trailerActive = true)
            else -> current
        }
        return state
    }

    fun onDetailLoaded(detail: TitleDetail, preferredLang: String = "fr"): CardPreviewState {
        val current = state
        if (current is CardPreviewState.Visible && sameTitle(current.title, detail.summary)) {
            state = current.copy(
                detail = detail,
                trailerKey = TrailerSelector.best(detail, preferredLang)?.key,
            )
        }
        return state
    }

    fun onToggleTrailer(active: Boolean): CardPreviewState {
        val current = state
        if (current is CardPreviewState.Visible && current.trailerKey != null) {
            state = current.copy(trailerActive = active)
        }
        return state
    }

    fun onDismiss(): CardPreviewState {
        state = CardPreviewState.Hidden
        return state
    }

    private fun sameTitle(a: TitleSummary, b: TitleSummary): Boolean = a.id == b.id && a.type == b.type
}

/** Position calculée du popover d'aperçu bureau dans son conteneur (parité `placeHover` de `hover.ts`). */
data class CardPreviewOffset(val x: Float, val y: Float)

/** Calculs purs de placement et de sélection de médias pour l'aperçu de carte. */
object CardPreviewLayout {
    fun placePopover(
        anchorLeft: Float,
        anchorTop: Float,
        anchorWidth: Float,
        anchorHeight: Float,
        popoverWidth: Float,
        popoverHeight: Float,
        viewportWidth: Float,
        viewportHeight: Float,
        margin: Float,
    ): CardPreviewOffset {
        val maxX = (viewportWidth - popoverWidth - margin).coerceAtLeast(margin)
        val maxY = (viewportHeight - popoverHeight - margin).coerceAtLeast(margin)
        val desiredX = anchorLeft + (anchorWidth - popoverWidth) / 2f
        val desiredY = anchorTop + (anchorHeight - popoverHeight) / 2f
        return CardPreviewOffset(
            x = desiredX.coerceIn(margin, maxX),
            y = desiredY.coerceIn(margin, maxY),
        )
    }

    fun backdropUrlFor(state: CardPreviewState.Visible): String? =
        state.detail?.summary?.backdropUrl
            ?: state.title.backdropUrl
            ?: state.detail?.summary?.posterUrl
            ?: state.title.posterUrl

    fun logoUrlFor(state: CardPreviewState.Visible): String? =
        state.detail?.summary?.logoUrl ?: state.title.logoUrl

    /** Hauteur de scène du bandeau supérieur (`mouseStage` de `tvPeek.ts`) : au-dessus de la carte survolée. */
    fun stageHeight(
        anchorTop: Float?,
        defaultHeight: Float,
        minHeight: Float = 220f,
        maxHeight: Float = 760f,
    ): Float {
        val fallback = defaultHeight.coerceAtMost(maxHeight)
        if (anchorTop == null) return fallback
        val available = anchorTop - 8f
        return if (available >= minHeight) available.coerceAtMost(maxHeight) else fallback
    }

    /** Décalage de départ de l'extrait : [requestedStartSec] seulement si l'extrait dure plus de `requestedStartSec + 10 s`. */
    fun clipStartFor(requestedStartSec: Double, durationSec: Double?): Double =
        if (requestedStartSec > 0.0 && (durationSec == null || durationSec > requestedStartSec + 10.0)) {
            requestedStartSec
        } else {
            0.0
        }
}
