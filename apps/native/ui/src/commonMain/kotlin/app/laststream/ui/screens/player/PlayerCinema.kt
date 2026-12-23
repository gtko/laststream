package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import app.laststream.core.model.CinemaState
import app.laststream.core.model.Friend
import app.laststream.core.model.HeatBar
import app.laststream.core.model.HeatRules
import app.laststream.core.api.systemNowMillis
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx

/**
 * Mode cinéma de la séance (sessionSocial.ts du web) : coupe le social du lecteur jusqu'à la fin du film ou pendant une
 * heure. Il ne survit pas à la fermeture du lecteur.
 */
@Stable
internal class PlayerCinema(private val clock: () -> Long = ::systemNowMillis) {
    var state by mutableStateOf(CinemaState()); private set

    val active: Boolean get() = state.active
    fun hides(e: CinemaElement): Boolean = CinemaRules.hides(state, e)
    fun toggleActive() { state = if (active) CinemaRules.stop(state) else CinemaRules.start(state, clock()) }
    fun choose(d: CinemaDuration) { state = CinemaRules.withDuration(state, d, clock()) }
    fun toggle(e: CinemaElement) { state = CinemaRules.toggle(state, e) }

    /** Relevé de position : le mode se lève à la fin du film ou une fois l'heure écoulée. */
    fun tick(timeSec: Double, durationSec: Double) {
        if (CinemaRules.filmEnded(state, timeSec, durationSec) || CinemaRules.expired(state, clock())) state = CinemaRules.stop(state)
    }
}

/** Libellés du panneau (`CINEMA_LABELS`, `DURATIONS` de cinemaView.ts). */
internal object CinemaTexts {
    fun element(e: CinemaElement): String = when (e) {
        CinemaElement.Notes -> tx("Notes et emojis", "Notes and emojis")
        CinemaElement.Markers -> tx("Marqueurs et carte de chaleur", "Markers and heat map")
        CinemaElement.FriendsPresence -> tx("« Un ami regarde aussi »", "“A friend is watching too”")
    }

    fun duration(d: CinemaDuration): String = when (d) {
        CinemaDuration.Film -> tx("Jusqu’à la fin de ce film", "Until the end of this film")
        CinemaDuration.Hour -> tx("Pendant 1 heure", "For 1 hour")
    }

    /** « Camille regarde aussi » ou « Camille et 2 autres regardent aussi ». */
    fun watching(name: String, others: Int): String = when (others) {
        0 -> tx("$name regarde aussi", "$name is watching too")
        1 -> tx("$name et 1 autre regardent aussi", "$name and 1 other are watching too")
        else -> tx("$name et $others autres regardent aussi", "$name and $others others are watching too")
    }
}

/** Panneau du mode cinéma : l'activer, sa durée, ce qu'il masque. */
@Composable
internal fun CinemaPanel(cinema: PlayerCinema) {
    val c = cinema.state
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        val label = if (c.active) tx("Désactiver le mode cinéma", "Turn cinema mode off") else tx("Activer le mode cinéma", "Turn cinema mode on")
        PanelOption(label, tx("Coupe le social pendant la lecture", "Mutes social while you watch"), c.active, cinema::toggleActive)
        PanelHeading(tx("Durée", "Duration"))
        CinemaDuration.entries.forEach { d -> PanelOption(CinemaTexts.duration(d), null, d == c.duration, { cinema.choose(d) }) }
        PanelHeading(tx("Masquer", "Hide"))
        CinemaElement.entries.forEach { e -> PanelOption(CinemaTexts.element(e), null, e in c.hidden, { cinema.toggle(e) }) }
    }
}

/** Amis sur ce titre dont la position est connue : le premier est celui sur lequel on peut se caler. */
internal fun watchPeers(friends: List<Friend>): List<Friend> = friends.filter { it.watching?.positionSec?.isFinite() == true }

private const val FRIENDS_REFRESH_MS = 30_000L

/** Puce « Camille regarde aussi · 1:12:20 » (`.lp-watchchip`), en haut à droite avec les commandes ; un clic s'y cale. */
@Composable
internal fun BoxScope.WatchChip(session: PlayerSession, cinema: PlayerCinema, visible: Boolean, onSeek: (Double) -> Unit) {
    val snapshot by session.graph.social.friends.collectAsState()
    // Position de l'ami relue à l'ouverture des commandes, au plus toutes les 30 s.
    var readAt by remember { mutableStateOf(0L) }
    LaunchedEffect(visible) {
        val now = systemNowMillis()
        if (visible && now - readAt > FRIENDS_REFRESH_MS) { readAt = now; runCatching { session.graph.social.refresh() } }
    }
    val peers = remember(snapshot, session.request) { watchPeers(PlayerSocialLogic.friendsWatching(snapshot, session.request)) }
    val first = peers.firstOrNull()
    val pos = first?.watching?.positionSec ?: 0.0
    val top = if (cinema.active) 122.dp else 78.dp
    AnimatedVisibility(
        visible && first != null && !cinema.hides(CinemaElement.FriendsPresence),
        Modifier.align(Alignment.TopEnd).padding(top = top, end = 24.dp),
        enter = fadeIn(tween(300)), exit = fadeOut(tween(300)),
    ) {
        if (first != null) ChipBody(CinemaTexts.watching(first.displayName, peers.size - 1) + " · " + EndTime.clock(pos)) { onSeek(pos) }
    }
}

@Composable
private fun ChipBody(text: String, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val shape = RoundedCornerShape(12.dp)
    val action = tx("Se caler", "Catch up")
    Row(
        Modifier.ring(playerRing(), 12.dp) { if (i.state.ringVisible) 1f else 0f }.clip(shape).background(colors.surface.copy(alpha = 0.88f))
            .border(1.dp, colors.line2, shape).lsClickable(i, onClick, label = "$text · $action").padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(text, style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.text, maxLines = 1)
        LsText(action, style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.accent, maxLines = 1)
    }
}

/** Carte de chaleur des réactions (`.lp-heat`) au-dessus de la barre ; les tranches à venir sont estompées (anti-spoiler). */
@Composable
internal fun HeatStrip(bars: List<HeatBar>, state: State<PlayerState>) {
    if (bars.isEmpty()) return
    val colors = Ls.colors
    val at by remember(bars.size) { derivedStateOf { HeatRules.bucketAt(state.value.positionSec, state.value.durationSec, bars.size) } }
    Row(
        Modifier.testTag("carte-de-chaleur").fillMaxWidth().height(22.dp),
        verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        bars.forEachIndexed { i, b ->
            Box(
                Modifier.weight(1f).height((b.height * 22).coerceAtLeast(2f).dp)
                    .graphicsLayer { alpha = if (i > at) 0.35f else 0.85f }.background(heatTint(b.level, colors.line3, colors.accent)),
            )
        }
    }
}

/** Teinte d'une barre (`.lp-heat-b.lv0..3`) : du gris de la barre à l'accent. */
internal fun heatTint(level: Int, base: Color, accent: Color): Color = lerp(base, accent, level / 3f)
