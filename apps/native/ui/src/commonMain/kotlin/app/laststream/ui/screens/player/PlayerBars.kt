package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.screens.detail.tx

/** Ce que voit la barre : panneau ouvert, appareil, fonctions disponibles (`hidden` des boutons du web). */
internal data class BarContext(
    val panel: PlayerPanel,
    val open: (PlayerPanel) -> Unit,
    val tv: Boolean,
    val wide: Boolean,
    val social: Boolean,
    val onParty: (() -> Unit)? = null,
    val cinemaOn: Boolean = false,
)

/** Libellé du bouton du mode cinéma selon son état (ui.ts `setCinemaActive`). */
internal fun cinemaLabel(on: Boolean): String = if (on) tx("Mode cinéma actif", "Cinema mode on") else tx("Mode cinéma : couper le social", "Cinema mode: mute social")

/**
 * Icônes de droite de la barre haute (`.lp-top-r` de ui.ts), dans l'ordre du web : Watch party, Qui est à l'écran ?,
 * Chercher une réplique (D), Infos, Réglages. Image dans l'image, réduction et cast n'existent pas dans l'app native.
 */
@Composable
internal fun TopActions(c: BarContext) {
    c.onParty?.let { if (!c.tv) PlayerButton(LsPlayerIcons.People, tx("Watch party", "Watch party"), it) }
    PlayerButton(LsPlayerIcons.Who, tx("Qui est à l’écran ?", "Who’s on screen?"), { c.open(PlayerPanel.Who) }, active = c.panel == PlayerPanel.Who)
    PlayerButton(LsPlayerIcons.Dialog, tx("Chercher une réplique (D)", "Find a line (D)"), { c.open(PlayerPanel.Dialog) }, active = c.panel == PlayerPanel.Dialog)
    PlayerButton(LsPlayerIcons.Info, tx("Infos", "Info"), { c.open(PlayerPanel.Info) }, active = c.panel == PlayerPanel.Info)
    PlayerButton(LsPlayerIcons.Gear, tx("Réglages (vitesse, options)", "Settings (speed, options)"), { c.open(PlayerPanel.Speed) }, active = c.panel == PlayerPanel.Speed)
}

/** Commandes de la ligne du bas, gauche : lecture, ±10 s, volume, temps, heure de fin (`.lp-grp`). */
internal class LeftControls(
    val playFocus: FocusRequester,
    val onToggle: () -> Unit,
    val onSeek: (Double) -> Unit,
    val remaining: Boolean,
    val onToggleRemaining: () -> Unit,
    val compactTouch: Boolean,
    val desktop: Boolean,
)

/**
 * Ligne du bas (`.lp-row`) : à gauche lecture, ±10 s, volume, temps, heure de fin ; à droite, dans l'ordre du web,
 * Épisode suivant, Épisodes, Marquer un segment, Réagir ici, Partager, Mode cinéma, Audio et sous-titres, Sources, Plein écran.
 * TV : ni marquage, ni partage, ni plein écran (player-ui.css, `html[data-device="tv"]`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BottomRow(ps: State<PlayerState>, session: PlayerSession, left: LeftControls, c: BarContext, window: WindowControls?, onNext: () -> Unit) {
    val buttons = BarLayout.right(c, session.nextEpisode != null, session.episodes.isNotEmpty(), window != null)
    // `.lp-row` et `.lp-grp` passent à la ligne (flex-wrap) quand la largeur manque, comme le web.
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
        LeftGroup(ps, session.engine, left)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End), itemVerticalAlignment = Alignment.CenterVertically) {
            buttons.forEach { b -> RightButton(b, c, window, onNext) }
        }
    }
}

@Composable
private fun LeftGroup(ps: State<PlayerState>, engine: app.laststream.player.PlayerEngine, left: LeftControls) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!left.compactTouch) {
            PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), left.onToggle, focusRequester = left.playFocus)
            PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { left.onSeek(-PlayerRemote.STEP_SEC) })
            PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { left.onSeek(PlayerRemote.STEP_SEC) })
        }
        if (left.desktop) VolumeControl(ps, { engine.setMuted(it) }, { engine.setVolume(it); if (it > 0) engine.setMuted(false) })
        Box(Modifier.padding(start = 10.dp)) { TimeLabel(ps, left.remaining, left.onToggleRemaining) }
        EndsLabel(ps)
    }
}

@Composable
private fun RightButton(b: BarButton, c: BarContext, window: WindowControls?, onNext: () -> Unit) {
    val label = c.wide
    when (b) {
        BarButton.Next -> PlayerTextButton(LsPlayerIcons.Next, Strings.current.nextEpisode, onNext, showLabel = label)
        BarButton.Episodes -> PlayerTextButton(LsPlayerIcons.List, PlayerTexts.current.episodes, { c.open(PlayerPanel.Episodes) }, active = c.panel == PlayerPanel.Episodes, showLabel = label)
        BarButton.Mark -> PlayerButton(LsPlayerIcons.Mark, tx("Marquer un segment (intro, récap, générique)", "Mark a segment (intro, recap, credits)"), { c.open(PlayerPanel.Mark) }, active = c.panel == PlayerPanel.Mark)
        BarButton.React -> PlayerTextButton(LsPlayerIcons.React, tx("Réagir ici", "React here"), { c.open(PlayerPanel.React) }, active = c.panel == PlayerPanel.React, showLabel = label)
        BarButton.Share -> PlayerButton(LsPlayerIcons.Share, tx("Partager", "Share"), { c.open(PlayerPanel.Share) }, active = c.panel == PlayerPanel.Share)
        BarButton.Cinema -> PlayerButton(LsPlayerIcons.Cinema, cinemaLabel(c.cinemaOn), { c.open(PlayerPanel.Cinema) }, active = c.cinemaOn || c.panel == PlayerPanel.Cinema)
        BarButton.Tracks -> PlayerTextButton(LsPlayerIcons.Tracks, tx("Audio et sous-titres", "Audio and subtitles"), { c.open(PlayerPanel.Tracks) }, active = c.panel == PlayerPanel.Tracks, showLabel = label)
        BarButton.Sources -> PlayerTextButton(LsPlayerIcons.Source, Strings.current.sources, { c.open(PlayerPanel.Sources) }, active = c.panel == PlayerPanel.Sources, showLabel = label)
        BarButton.Full -> window?.let { w -> PlayerButton(if (w.isFullscreen) LsPlayerIcons.FullExit else LsPlayerIcons.Full, tx("Plein écran (F)", "Full screen (F)"), { w.toggleFullscreen() }) }
    }
}

/** Boutons de droite de la ligne du bas, dans l'ordre du web. */
internal enum class BarButton { Next, Episodes, Mark, React, Share, Cinema, Tracks, Sources, Full }

/** Boutons visibles (`hidden` du web) : TV sans marquage, partage ni plein écran ; Réagir ici seulement sur un titre TMDB. */
internal object BarLayout {
    fun right(c: BarContext, hasNext: Boolean, hasEpisodes: Boolean, hasWindow: Boolean): List<BarButton> = BarButton.entries.filter { b ->
        when (b) {
            BarButton.Next -> hasNext
            BarButton.Episodes -> hasEpisodes
            BarButton.Mark, BarButton.Share -> !c.tv
            BarButton.React, BarButton.Cinema -> c.social
            BarButton.Tracks, BarButton.Sources -> true
            BarButton.Full -> hasWindow && !c.tv
        }
    }
}
