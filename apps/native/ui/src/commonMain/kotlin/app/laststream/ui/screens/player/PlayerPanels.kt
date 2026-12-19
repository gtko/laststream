package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.ui.screens.detail.tx

/** Où et comment s'ouvrent les panneaux : panneau ouvert, fermeture, focus, largeur, hauteur de la barre du bas. */
internal class PanelHost(
    val panel: PlayerPanel,
    val close: () -> Unit,
    val focus: FocusRequester,
    val wide: Boolean,
    val barH: Dp,
    val onFocus: (Boolean) -> Unit,
)

/** Textes du titre en cours pour le panneau Infos. */
internal class PanelTexts(val title: String, val episodeLine: String?, val synopsis: String?, val rating: Double?)

/**
 * Panneaux du lecteur (`.lp-panel` de player.css) : à droite, ils s'arrêtent au-dessus de la barre du bas (`--lp-bar-h`)
 * et entrent en glissant de 24 dp avec un fondu (lp-slide, 0,2 s), sans assombrir la vidéo ; un toucher sur l'image les
 * ferme. « Réagir ici » est un popover au-dessus de la barre (`.lp-react`), pas un panneau.
 */
@Composable
internal fun BoxScope.PanelLayer(h: PanelHost, ctx: PanelContext, notes: PlayerNotes, party: (() -> Unit)?, texts: PanelTexts) {
    val open = h.panel != PlayerPanel.None
    if (open) Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { h.close() } })
    val shift = with(LocalDensity.current) { 24.dp.roundToPx() }
    AnimatedVisibility(
        open && !h.panel.isPopover,
        Modifier.align(Alignment.TopEnd).padding(bottom = h.barH),
        enter = slideInHorizontally(tween(200)) { shift } + fadeIn(tween(200)),
        exit = fadeOut(tween(120)),
    ) {
        var shown by remember { mutableStateOf(h.panel) }
        if (h.panel != PlayerPanel.None && !h.panel.isPopover) shown = h.panel
        Box(Modifier.focusRequester(h.focus).onFocusChanged { h.onFocus(it.hasFocus) }) { PanelBody(shown, h, ctx, party, texts) }
    }
    AnimatedVisibility(
        h.panel == PlayerPanel.React && notes.available,
        Modifier.align(Alignment.BottomEnd).padding(end = if (app.laststream.ui.design.Ls.metrics.isMobile) 16.dp else 120.dp, bottom = h.barH + 8.dp),
        enter = slideInVertically(tween(200)) { it / 6 } + fadeIn(tween(200)),
        exit = fadeOut(tween(120)),
    ) {
        val first = remember { FocusRequester() }
        LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
        Box(Modifier.onFocusChanged { h.onFocus(it.hasFocus) }) {
            ReactPopover(notes, ctx.state.value.positionSec, first) { err -> if (err != null) ctx.toast(err) else h.close() }
        }
    }
    CinemaPopover(h, ctx, notes)
}

/** Popovers au-dessus de la barre (« Réagir ici », mode cinéma), pas des panneaux latéraux. */
internal val PlayerPanel.isPopover: Boolean get() = this == PlayerPanel.React || this == PlayerPanel.Cinema

/** Menu du mode cinéma (`.lp-cinema-menu`) : à 150 dp du bord droit, 8 dp au-dessus de la barre. */
@Composable
private fun BoxScope.CinemaPopover(h: PanelHost, ctx: PanelContext, notes: PlayerNotes) {
    AnimatedVisibility(
        h.panel == PlayerPanel.Cinema && notes.available,
        Modifier.align(Alignment.BottomEnd).padding(start = 16.dp, end = if (app.laststream.ui.design.Ls.metrics.isMobile) 16.dp else 150.dp, bottom = h.barH + 8.dp),
        enter = slideInVertically(tween(200)) { it / 6 } + fadeIn(tween(200)),
        exit = fadeOut(tween(120)),
    ) {
        val first = remember { FocusRequester() }
        LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
        Box(Modifier.onFocusChanged { h.onFocus(it.hasFocus) }) {
            val st = ctx.state.value
            CinemaMenu(notes.cinema, st.durationSec - st.positionSec, first)
        }
    }
}

@Composable
private fun PanelBody(shown: PlayerPanel, h: PanelHost, ctx: PanelContext, party: (() -> Unit)?, texts: PanelTexts) {
    val s = ctx.session
    when (shown) {
        PlayerPanel.Tracks -> SidePanel(tx("Audio et sous-titres", "Audio and subtitles"), null, wide = h.wide, onClose = h.close) {
            TracksWithOnline(ctx.state, { k, id -> ctx.subs.select(ctx.state.value.tracks, k, id) }) { ctx.open(PlayerPanel.Subtitles) }
        }
        PlayerPanel.Speed -> SidePanel(tx("Réglages", "Settings"), null, wide = false, onClose = h.close) { SettingsPanel(ctx) }
        PlayerPanel.Sources -> SidePanel(Strings.current.sources, null, wide = false, onClose = h.close) {
            SourcePicker(listOfNotNull(texts.title, texts.episodeLine).joinToString(" · "), s.sources, s.current, s.budget) { s.switchTo(it); h.close() }
        }
        PlayerPanel.Info -> SidePanel(panelTitle(shown), null, wide = false, onClose = h.close) { InfoPanel(ctx, texts.title, texts.episodeLine, texts.synopsis, texts.rating) }
        PlayerPanel.Share -> SidePanel(panelTitle(shown), null, wide = false, onClose = h.close) { SharePanel(ctx, party) }
        PlayerPanel.None, PlayerPanel.React, PlayerPanel.Cinema -> {}
        else -> SidePanel(panelTitle(shown), null, wide = false, onClose = h.close) { FeaturePanel(shown, ctx) }
    }
}
