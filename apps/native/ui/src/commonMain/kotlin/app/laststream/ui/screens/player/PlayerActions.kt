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
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.PlayerTexts
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.screens.detail.tx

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
    private val onFeedback: (HudFeedback) -> Unit = {},
) {
    private val playing get() = session.phase == PlayerPhase.Playing

    fun run(a: KeyAction): Boolean {
        val st = engine.state.value
        when (a) {
            KeyAction.TogglePlay -> togglePlay()
            is KeyAction.Seek -> seekBy(a.by)
            is KeyAction.Volume -> adjustVolume(st, a.by)
            KeyAction.Fullscreen -> window?.toggleFullscreen() ?: return false
            KeyAction.Mute -> toggleMute(st)
            KeyAction.Skip -> SkipLogic.active(extras.segments, st.positionSec)?.let(extras::skip) ?: return false
            KeyAction.Dialog -> openPanel(PlayerPanel.Dialog)
            is KeyAction.Open -> return open(a.panel)
            KeyAction.Next -> return session.playNext()
            is KeyAction.Chapter -> return playing && extras.jumpChapter(st.positionSec, a.dir)
            KeyAction.Clip -> if (playing) clip() else return false
        }
        return true
    }

    private fun adjustVolume(st: PlayerState, delta: Int) {
        val vol = (st.volume + delta).coerceIn(0, 100)
        engine.setVolume(vol)
        if (vol > 0 && st.muted) engine.setMuted(false)
        val icon = if (vol == 0) LsPlayerIcons.Mute else LsPlayerIcons.Volume
        onFeedback(HudFeedback(systemNowMillis(), "${tx("Volume", "Volume")} · $vol %", icon, vol / 100f))
    }

    private fun toggleMute(st: PlayerState) {
        val next = !st.muted
        engine.setMuted(next)
        val label = if (next) tx("Son coupé", "Muted") else "${tx("Volume", "Volume")} · ${st.volume} %"
        val icon = if (next) LsPlayerIcons.Mute else LsPlayerIcons.Volume
        onFeedback(HudFeedback(systemNowMillis(), label, icon, if (next) 0f else st.volume / 100f))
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
    nav: Navigator,
) = PanelContext(
    session, extras, subs, state, open, close, toast,
    openPerson = { id -> close(); nav.go(Route.Person(id)) },
    // La soirée remplace le lecteur : elle relance la lecture pour tout le monde.
    openParty = { id -> close(); nav.replace(Route.Party(id)) },
)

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
