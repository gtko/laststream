package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind

/** Exécution des raccourcis clavier ([PlayerKeys]) : vrai si l'action a été prise en compte. */
internal class PlayerActions(
    private val togglePlay: () -> Unit,
    private val seekBy: (Double) -> Unit,
    private val window: WindowControls?,
    private val engine: PlayerEngine,
    private val session: PlayerSession,
    private val extras: PlayerExtras,
    private val openPanel: (PlayerPanel) -> Unit,
    private val clip: () -> Unit,
) {
    private val playing get() = session.phase == PlayerPhase.Playing

    fun run(a: KeyAction): Boolean {
        val st = engine.state.value
        when (a) {
            KeyAction.TogglePlay -> togglePlay()
            is KeyAction.Seek -> seekBy(a.by)
            is KeyAction.Volume -> engine.setVolume((st.volume + a.by).coerceIn(0, 100))
            KeyAction.Fullscreen -> window?.toggleFullscreen() ?: return false
            KeyAction.Mute -> engine.setMuted(!st.muted)
            KeyAction.Skip -> SkipLogic.active(extras.segments, st.positionSec)?.let(extras::skip) ?: return false
            KeyAction.Dialog -> openPanel(PlayerPanel.Dialog)
            is KeyAction.Open -> return open(a.panel)
            KeyAction.Next -> return session.playNext()
            is KeyAction.Chapter -> return playing && extras.jumpChapter(st.positionSec, a.dir)
            KeyAction.Clip -> if (playing) clip() else return false
        }
        return true
    }

    private fun open(panel: PlayerPanel): Boolean {
        if (panel == PlayerPanel.Episodes && session.episodes.isEmpty()) return false
        openPanel(panel)
        return true
    }
}

/** Contexte des panneaux (lu à l'ouverture d'un panneau). */
internal fun panelCtx(
    session: PlayerSession,
    extras: PlayerExtras,
    subs: SubtitleTools,
    state: State<PlayerState>,
    open: (PlayerPanel) -> Unit,
    close: () -> Unit,
    toast: (String) -> Unit,
    openPerson: (String) -> Unit = {},
) = PanelContext(session, extras, subs, state, open, close, toast, openPerson)

/** Audio et sous-titres du fichier, puis accès aux sous-titres en ligne et à la synchro. */
@Composable
internal fun TracksWithOnline(state: State<PlayerState>, onSelect: (TrackKind, Int?) -> Unit, onOnline: () -> Unit) {
    Column {
        Box(Modifier.weight(1f)) { TracksPanel(state, onSelect, remember { FocusRequester() }) }
        Box(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 16.dp)) {
            PanelOption(PlayerTexts.current.onlineSubtitles, PlayerTexts.current.subtitleSync, false, onOnline)
        }
    }
}
