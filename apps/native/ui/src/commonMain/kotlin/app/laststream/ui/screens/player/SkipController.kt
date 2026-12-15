package app.laststream.ui.screens.player

import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment

/** Ce que le lecteur doit faire à un instant donné (résultat de [SkipController.step] et [SkipController.activate]). */
internal sealed interface SkipStep {
    /** Rien à proposer. */
    data object Idle : SkipStep
    /** Afficher le bouton « Passer… » de ce segment. */
    data class Offer(val segment: SkipSegment) : SkipStep
    /** Sauter à [toSec]. */
    data class Seek(val segment: SkipSegment, val toSec: Double) : SkipStep
    /** Générique final : lancer l'épisode suivant. */
    data class Next(val segment: SkipSegment) : SkipStep
}

/**
 * Logique pure des sauts (apps/web/src/player/skip.ts) : segment actif à l'instant `t`, bouton ou saut automatique, et
 * action du bouton. Un segment n'est sauté automatiquement qu'une fois : après un saut (auto ou à la main), un retour en
 * arrière dans la plage ne le saute pas de nouveau, le bouton reste proposé.
 */
internal class SkipController(segments: List<SkipSegment>, private val autoSkip: (SkipKind) -> Boolean = { false }) {
    private val usable = segments
        .filter { it.startSec >= 0 && it.endSec - it.startSec >= MIN_LENGTH_SEC && it.startSec.isFinite() && it.endSec.isFinite() }
        .sortedBy { it.startSec }
    private val handled = mutableSetOf<SkipSegment>()

    val isEmpty: Boolean get() = usable.isEmpty()

    /** Étape à `t` (secondes) : [SkipStep.Offer] si le bouton doit s'afficher, [SkipStep.Seek] ou [SkipStep.Next] en automatique. */
    fun step(t: Double, duration: Double, hasNext: Boolean): SkipStep {
        val seg = usable.firstOrNull { active(it, t, duration, hasNext) } ?: return SkipStep.Idle
        if (seg !in handled && autoSkip(seg.kind)) return activate(seg, duration, hasNext)
        return SkipStep.Offer(seg)
    }

    /** Action du bouton (ou du saut automatique) : le segment est marqué traité. */
    fun activate(seg: SkipSegment, duration: Double, hasNext: Boolean): SkipStep {
        handled += seg
        if (seg.kind == SkipKind.Credits) return if (hasNext) SkipStep.Next(seg) else SkipStep.Seek(seg, target(seg, duration))
        return SkipStep.Seek(seg, target(seg, duration))
    }

    private fun target(seg: SkipSegment, duration: Double): Double =
        if (duration > 0) seg.endSec.coerceAtMost(duration - END_MARGIN_SEC).coerceAtLeast(seg.startSec) else seg.endSec

    private fun active(seg: SkipSegment, t: Double, duration: Double, hasNext: Boolean): Boolean = when (seg.kind) {
        SkipKind.Credits -> hasNext && validCredits(seg, duration) && t >= seg.startSec && t < seg.endSec.coerceAtMost(duration)
        else -> t >= seg.startSec - LEAD_SEC && t < seg.endSec - END_MARGIN_SEC
    }

    /** Un générique n'est retenu que s'il commence dans les 15 % finaux (4 min au plus), comme le web. */
    private fun validCredits(seg: SkipSegment, duration: Double): Boolean =
        duration > 0 && seg.startSec < duration && seg.startSec >= duration - minOf(duration * CREDITS_SHARE, CREDITS_MAX_SEC)

    private companion object {
        const val MIN_LENGTH_SEC = 3.0
        const val LEAD_SEC = 0.25
        const val END_MARGIN_SEC = 1.0
        const val CREDITS_SHARE = 0.15
        const val CREDITS_MAX_SEC = 240.0
    }
}
