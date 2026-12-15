package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.produceState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.screens.detail.tx

/** Libellé du bouton : « Passer l'intro », « Passer le récap », « Passer le générique », « Passer l'aperçu ». */
internal fun skipLabel(kind: SkipKind): String = when (kind) {
    SkipKind.Intro -> tx("Passer l’intro", "Skip intro")
    SkipKind.Recap -> tx("Passer le récap", "Skip recap")
    SkipKind.Credits -> tx("Passer le générique", "Skip credits")
    SkipKind.Preview -> tx("Passer l’aperçu", "Skip preview")
}

/** Bouton « Passer… » (`.lp-skip`) : focusable, pris par la sélection de la télécommande quand il apparaît. */
@Composable
internal fun SkipButton(segment: SkipSegment, onClick: () -> Unit, focusRequester: FocusRequester, modifier: Modifier = Modifier) {
    LsButton(skipLabel(segment.kind), onClick, modifier, kind = LsButtonKind.Ghost, focusRequester = focusRequester)
}

/**
 * Segment à proposer à la position courante : suit la position, exécute les sauts automatiques et renvoie null hors
 * segment, hors lecture ou tant que les segments ne sont pas chargés.
 */
@Composable
internal fun rememberSkipOffer(session: PlayerSession, ps: State<PlayerState>): State<SkipSegment?> {
    val controller = session.skip
    val playing = session.phase == PlayerPhase.Playing
    return produceState<SkipSegment?>(null, controller, playing) {
        value = null
        if (controller == null || !playing) return@produceState
        snapshotFlow { ps.value.positionSec }.collect {
            val step = if (ps.value.started) session.skipStep() else SkipStep.Idle
            value = (step as? SkipStep.Offer)?.segment
            session.applySkip(step)
        }
    }
}
