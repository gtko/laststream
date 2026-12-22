package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import app.laststream.core.i18n.PlayerTexts
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.OverlayNav
import app.laststream.ui.screens.detail.tx

/** Bulles posées au-dessus de la barre : réagir à l'instant affiché, marquer un segment. Les flèches y restent. */
@Composable
internal fun BoxScope.PlayerBubbles(
    reactOpen: Boolean,
    markBarOpen: Boolean,
    session: PlayerSession,
    extras: PlayerExtras,
    notes: PlayerNotesController,
    ps: State<PlayerState>,
    toast: LsToastState,
    onClose: () -> Unit,
    onScrub: (Double) -> Unit,
) {
    if (session.phase != PlayerPhase.Playing) return
    if (reactOpen) OverlayNav("bulle de réaction") { ReactBubble(session, notes, ps, toast, onClose) }
    if (markBarOpen) OverlayNav("bulle de segment") { MarkBubble(extras, ps, toast, onClose, onScrub) }
}

@Composable
private fun BoxScope.ReactBubble(session: PlayerSession, notes: PlayerNotesController, ps: State<PlayerState>, toast: LsToastState, onClose: () -> Unit) {
    fun post(emoji: Boolean, body: String, done: (Boolean) -> Unit) {
        onClose()
        notes.post(session.request, ps.value.positionSec, emoji = emoji, body = body, onDone = done)
    }
    ReactPopover(
        positionSec = ps.value.positionSec,
        onPickEmoji = { emoji ->
            post(emoji = true, emoji) { ok -> if (!ok) toast.show(tx("Réaction affichée localement.", "Reaction shown locally.")) }
        },
        onPostText = { text ->
            post(emoji = false, text) { ok ->
                toast.show(if (ok) tx("Note posée sur la barre.", "Note added to timeline.") else tx("Note affichée localement.", "Note shown locally."))
            }
        },
        onDismiss = onClose,
    )
}

@Composable
private fun BoxScope.MarkBubble(extras: PlayerExtras, ps: State<PlayerState>, toast: LsToastState, onClose: () -> Unit, onScrub: (Double) -> Unit) {
    MarkBarPopover(
        currentTimeSec = ps.value.positionSec,
        durationSec = ps.value.durationSec,
        onScrub = onScrub,
        onSend = { kind, range ->
            extras.saveMark(kind, range) { ok -> toast.show(if (ok) PlayerTexts.current.markSaved else PlayerTexts.current.markInvalid) }
            onClose()
        },
        onClose = onClose,
    )
}
