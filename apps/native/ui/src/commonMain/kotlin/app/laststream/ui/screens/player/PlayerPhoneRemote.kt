package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.RemotePlayerState
import app.laststream.core.model.RemoteTrack
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind
import app.laststream.ui.shell.LocalRemoteTargets
import app.laststream.ui.shell.RemotePlayer
import kotlin.math.roundToInt

/** Lecteur piloté par le téléphone (player/sessionRemote.ts du web) : mêmes actions que les boutons et le clavier. */
internal class PlayerPhoneRemote(
    private val session: PlayerSession,
    private val engine: PlayerEngine,
    private val extras: PlayerExtras,
    private val subs: SubtitleTools,
    private val actions: PlayerActions,
    private val leave: () -> Unit,
) : RemotePlayer {
    private val state: PlayerState get() = engine.state.value

    override fun snapshot(): RemotePlayerState {
        val s = state
        return RemotePlayerState(
            title = session.request.title.title,
            subtitle = episodeLine(session).orEmpty(),
            ready = session.phase == PlayerPhase.Playing,
            paused = s.paused,
            positionSec = s.positionSec.toInt(),
            durationSec = s.durationSec.toInt(),
            volume = s.volume / 100.0,
            muted = s.muted,
            audio = tracks(s, TrackKind.Audio),
            subtitles = tracks(s, TrackKind.Subtitle),
            canNext = session.nextEpisode != null,
            canSkip = SkipLogic.active(extras.segments, s.positionSec) != null,
        )
    }

    private fun tracks(s: PlayerState, kind: TrackKind) = s.tracks.filter { it.kind == kind }.map { t ->
        val (name, detail) = trackLabel(t)
        RemoteTrack(t.id.toString(), listOfNotNull(name, detail).joinToString(" · "), t.selected)
    }

    override fun run(command: PhoneCommand.Playback) {
        when (command) {
            PhoneCommand.Toggle -> actions.run(KeyAction.TogglePlay)
            PhoneCommand.Play -> if (state.paused) actions.run(KeyAction.TogglePlay)
            PhoneCommand.Pause -> if (!state.paused) actions.run(KeyAction.TogglePlay)
            is PhoneCommand.SeekBy -> actions.run(KeyAction.Seek(command.seconds))
            is PhoneCommand.SeekTo -> if (session.phase == PlayerPhase.Playing) engine.seek(command.seconds)
            is PhoneCommand.Volume -> {
                engine.setMuted(false)
                engine.setVolume((command.level * 100).roundToInt())
            }
            is PhoneCommand.Mute -> engine.setMuted(command.on)
            is PhoneCommand.AudioTrack -> command.id.toIntOrNull()?.let { subs.select(state.tracks, TrackKind.Audio, it) }
            is PhoneCommand.SubtitleTrack -> subs.select(state.tracks, TrackKind.Subtitle, command.id?.toIntOrNull())
            PhoneCommand.NextEpisode -> actions.run(KeyAction.Next)
            PhoneCommand.Skip -> actions.run(KeyAction.Skip)
            PhoneCommand.Stop -> leave()
        }
    }
}

/** Offre [player] au téléphone tant que le lecteur est à l'écran. */
@Composable
internal fun PhoneRemotePlayer(player: PlayerPhoneRemote) {
    val targets = LocalRemoteTargets.current
    DisposableEffect(targets, player) {
        targets.player = player
        onDispose { if (targets.player === player) targets.player = null }
    }
}
