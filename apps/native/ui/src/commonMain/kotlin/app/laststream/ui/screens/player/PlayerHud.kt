package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.screens.detail.tx

/** État regroupé de la barre inférieure du lecteur. */
internal data class BottomBarState(
    val wide: Boolean,
    val desktop: Boolean,
    val compactTouch: Boolean,
    val remaining: Boolean,
    val panel: PlayerPanel,
    val hasChapters: Boolean,
    val reactOpen: Boolean,
    val markBarOpen: Boolean,
    val cinemaOn: Boolean,
)

/** Actions de la barre inférieure du lecteur. */
internal data class BottomBarActions(
    val onToggleRemaining: () -> Unit,
    val openPanel: (PlayerPanel) -> Unit,
    val onTogglePlay: () -> Unit,
    val onSeek: (Double) -> Unit,
    val onNext: () -> Unit,
    val onReact: () -> Unit,
    val onMarkBar: () -> Unit,
)

/** Barre inférieure animée (SeekBar enrichie + contrôles). */
@Composable
internal fun BoxScope.PlayerBottomBarLayer(
    visible: Boolean,
    ps: State<PlayerState>,
    session: PlayerSession,
    extras: PlayerExtras,
    notes: PlayerNotesController,
    hPad: Dp,
    seekFocus: FocusRequester,
    playFocus: FocusRequester,
    barState: BottomBarState,
    barActions: BottomBarActions,
    window: WindowControls? = null,
    onWake: () -> Unit = {},
) {
    AnimatedVisibility(
        visible,
        Modifier.align(Alignment.BottomStart),
        enter = fadeIn(tween(300)) + slideInVertically(tween(300)) { 12 },
        exit = fadeOut(tween(300)) + slideOutVertically(tween(300)) { 12 },
    ) {
        val duration by remember { derivedStateOf { ps.value.durationSec } }
        val clusters = remember(notes.markers(), duration) { NotesTimelineLogic.cluster(notes.markers(), duration) }
        val heat = remember(notes.markers(), duration) { notes.heatBars(duration) }
        Column(Modifier.fillMaxWidth().padding(start = hPad, end = hPad, bottom = 20.dp)) {
            HeatStrip(heat, ps)
            SeekBar(
                ps, { session.engine.seek(it); onWake() }, focusRequester = seekFocus,
                marks = extras::marks, chapters = { extras.chapters },
                noteClusters = { clusters },
                antiSpoiler = notes.antiSpoiler,
                thumbnailUrl = session.currentEpisode?.stillUrl ?: session.request.title.backdropUrl,
            )
            PlayerBottomRow(ps, session, playFocus, barState, barActions, window)
        }
    }
}

@Composable
private fun PlayerBottomRow(
    ps: State<PlayerState>,
    session: PlayerSession,
    playFocus: FocusRequester,
    s: BottomBarState,
    a: BottomBarActions,
    window: WindowControls?,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        BottomLeftControls(ps, session, playFocus, s, a)
        BottomRightControls(session, s, a, window)
    }
}

@Composable
private fun BottomLeftControls(
    ps: State<PlayerState>,
    session: PlayerSession,
    playFocus: FocusRequester,
    s: BottomBarState,
    a: BottomBarActions,
) {
    val engine = session.engine
    val paused by remember { derivedStateOf { ps.value.paused } }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!s.compactTouch) {
            PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), a.onTogglePlay, focusRequester = playFocus)
            PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { a.onSeek(-PlayerRemote.STEP_SEC) })
            PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { a.onSeek(PlayerRemote.STEP_SEC) })
        }
        if (s.desktop) VolumeControl(ps, { engine.setMuted(it) }, { engine.setVolume(it); if (it > 0) engine.setMuted(false) })
        Box(Modifier.padding(start = 10.dp)) { TimeLabel(ps, s.remaining, a.onToggleRemaining) }
        EndsLabel(ps)
    }
}

private const val BAR_GAP = 4

/** Boutons de droite. Ils gardent leur libellé tant qu'il y a la place ([PlayerBarFit]) ; sur téléphone, la rangée défile. */
@Composable
private fun BottomRightControls(
    session: PlayerSession,
    s: BottomBarState,
    a: BottomBarActions,
    window: WindowControls?,
) {
    val names = BarNames(
        tracks = tx("Audio et sous-titres", "Audio and subtitles"),
        sources = Strings.current.sources,
        react = reactLabel(),
        episodes = PlayerTexts.current.episodes.takeIf { session.episodes.isNotEmpty() },
        next = Strings.current.nextEpisode.takeIf { session.nextEpisode != null },
    )
    val labels = names.labels()
    val round = 3 + (if (s.hasChapters) 1 else 0) + (if (window != null) 1 else 0)
    val fixed = List(round) { PLAYER_TEXT_BUTTON_ICON }
    BoxWithConstraints(contentAlignment = Alignment.CenterEnd) {
        val room = maxWidth.value.toInt()
        val shown = if (s.wide) names.all.zip(PlayerBarFit.shown(room, fixed, labels, BAR_GAP)).filter { it.second }.map { it.first } else emptyList()
        val tight = PlayerBarFit.iconsWidth(fixed, labels, BAR_GAP) > room
        Row(
            if (tight) Modifier.horizontalScroll(rememberScrollState()) else Modifier,
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(BAR_GAP.dp),
        ) {
            EpisodeButtons(names, shown, s, a)
            MomentButtons(names.react in shown, s, a)
            PlayerTextButton(LsPlayerIcons.Tracks, names.tracks, { a.openPanel(PlayerPanel.Tracks) }, active = s.panel == PlayerPanel.Tracks, showLabel = names.tracks in shown)
            PlayerTextButton(LsPlayerIcons.Source, names.sources, { a.openPanel(PlayerPanel.Sources) }, active = s.panel == PlayerPanel.Sources, showLabel = names.sources in shown)
            window?.let { w ->
                PlayerButton(if (w.isFullscreen) LsPlayerIcons.FullExit else LsPlayerIcons.Full, tx("Plein écran (F)", "Full screen (F)"), { w.toggleFullscreen() })
            }
        }
    }
}

/** Boutons à libellé de la barre ; [episodes] et [next] sont absents hors d'une série. */
private class BarNames(val tracks: String, val sources: String, val react: String, val episodes: String?, val next: String?) {
    /** Du plus utile au moins utile : le dernier est le premier à perdre son libellé. */
    val all: List<String> = listOfNotNull(tracks, sources, react, episodes, next)

    @Composable
    fun labels(): List<BarLabel> {
        val measurer = rememberTextMeasurer()
        val density = LocalDensity.current
        val style = playerTextStyle()
        return remember(all, style, density) {
            all.map { t ->
                val w = with(density) { measurer.measure(t, style, maxLines = 1).size.width.toDp().value.toInt() + 1 }
                BarLabel(PLAYER_TEXT_BUTTON_ICON, PLAYER_TEXT_BUTTON_ICON + PLAYER_TEXT_BUTTON_GAP + w)
            }
        }
    }
}

@Composable
private fun EpisodeButtons(names: BarNames, shown: List<String>, s: BottomBarState, a: BottomBarActions) {
    names.episodes?.let { PlayerTextButton(LsPlayerIcons.List, it, { a.openPanel(PlayerPanel.Episodes) }, active = s.panel == PlayerPanel.Episodes, showLabel = it in shown) }
    names.next?.let { PlayerTextButton(LsPlayerIcons.Next, it, a.onNext, showLabel = it in shown) }
}

/** Boutons sur l'instant affiché : chapitres, segment, réaction, extrait, mode cinéma. */
@Composable
private fun MomentButtons(reactLabel: Boolean, s: BottomBarState, a: BottomBarActions) {
    if (s.hasChapters) PlayerButton(LsIcons.Layers, PlayerTexts.current.chapters, { a.openPanel(PlayerPanel.Chapters) }, active = s.panel == PlayerPanel.Chapters)
    PlayerButton(MarkBracketsIcon, tx("Marquer un segment", "Mark segment"), a.onMarkBar, active = s.markBarOpen)
    ReactAccentButton(active = s.reactOpen, showLabel = reactLabel, onClick = a.onReact)
    PlayerButton(LsIcons.Share, tx("Partager un extrait (X)", "Share a clip (X)"), { a.openPanel(PlayerPanel.Clip) }, active = s.panel == PlayerPanel.Clip)
    PlayerButton(LsIcons.Film, tx("Mode cinéma", "Cinema mode"), { a.openPanel(PlayerPanel.Cinema) }, active = s.cinemaOn || s.panel == PlayerPanel.Cinema)
}

/** Couche animée de chargement cinéma (`CinemaLoadingView` + barre retour transparente). */
@Composable
internal fun PlayerCinemaLoaderLayer(
    session: PlayerSession,
    extras: PlayerExtras,
    ps: State<PlayerState>,
    episodeLine: String?,
    hPad: Dp,
    cancelFocus: FocusRequester,
    onBack: () -> Unit = {},
    onChooseSource: () -> Unit = {},
    onFocusControl: () -> Unit = {},
) {
    val visible = session.phase == PlayerPhase.Searching || session.phase == PlayerPhase.Loading
    val title = session.request.title
    AnimatedVisibility(visible, enter = fadeIn(tween(240)), exit = fadeOut(tween(380))) {
        val step by remember { derivedStateOf { loadingStep(session.phase, ps) } }
        val loadCtx = remember(extras.recap, title.overview, extras.cast) {
            CinemaLoaderLogic.buildContext(extras.recap, title.overview, extras.cast, tx("fr", "en") == "fr")
        }
        val msg = when (step) {
            0 -> Strings.current.searchingSources
            1 -> tx("Connexion à la source…", "Connecting to the source…")
            else -> tx("Mise en mémoire tampon…", "Buffering…")
        }
        Box(Modifier.fillMaxSize().onFocusChanged { if (it.hasFocus) onFocusControl() }) {
            CinemaLoadingView(
                model = CinemaLoaderModel(
                    backdropUrl = title.backdropUrl, logoUrl = title.logoUrl, title = title.title,
                    episodeLine = episodeLine, step = step, message = msg,
                    sourceLabel = session.current?.let { SourceChoice.qualityTag(it) ?: it.origin },
                    context = loadCtx, canChooseSource = session.sources.size > 1,
                ),
                onCancel = onBack, onChooseSource = onChooseSource, cancelFocus = cancelFocus,
            )
        }
        Box(Modifier.fillMaxWidth()) {
            TopBar(title.title, null, hPad, showActions = false, onBack = onBack, onSettings = {}, settingsOpen = false, transparentTitle = true)
        }
    }
}
