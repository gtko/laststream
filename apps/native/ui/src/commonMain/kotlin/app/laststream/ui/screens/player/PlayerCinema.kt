package app.laststream.ui.screens.player

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.systemNowMillis
import app.laststream.core.model.CinemaDuration
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.CinemaRules
import app.laststream.core.model.CinemaState
import app.laststream.core.model.HeatBar
import app.laststream.core.model.HeatRules
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

/**
 * Mode cinéma de la séance (sessionSocial.ts + playbackSocial.ts du web) : brouillon (durée, cases « Masquer ») tant
 * qu'il est coupé, puis état actif ; levé à la fin du film (« jusqu'à la fin de ce film ») ou à la fermeture du lecteur.
 */
@Stable
internal class PlayerCinema(private val clock: () -> Long = ::systemNowMillis) {
    var state by mutableStateOf(CinemaState()); private set

    val active: Boolean get() = CinemaRules.on(state, clock())
    fun hidden(): Set<CinemaElement> = CinemaRules.hidden(state, clock())
    fun hides(e: CinemaElement): Boolean = e in hidden()

    fun switch(on: Boolean) { state = if (on) CinemaRules.start(state, clock()) else CinemaRules.stop(state) }
    fun duration(d: CinemaDuration) { state = CinemaRules.withDuration(state, d) }
    fun toggle(e: CinemaElement) { state = CinemaRules.toggle(state, e) }

    /** Relevé de position : « jusqu'à la fin de ce film » lève le mode à la fin ; une heure écoulée aussi. */
    fun tick(timeSec: Double, durationSec: Double) {
        if (CinemaRules.filmEnded(state, timeSec, durationSec) || (state.active && !active)) state = CinemaRules.stop(state)
    }
}

/** Libellés du menu (`CINEMA_LABELS`, `DURATIONS` de cinemaView.ts). */
internal object CinemaTexts {
    fun element(e: CinemaElement): String = when (e) {
        CinemaElement.Bubbles -> tx("Bulles de messages", "Message bubbles")
        CinemaElement.Notes -> tx("Notes et emojis", "Notes and emojis")
        CinemaElement.Markers -> tx("Marqueurs sur la barre", "Markers on the bar")
        CinemaElement.FriendsPresence -> tx("« Un ami regarde aussi »", "“A friend is watching too”")
        CinemaElement.MyPresence -> tx("Ma présence (invisible)", "My presence (invisible)")
        CinemaElement.PartyRequests -> tx("Demandes de watch party", "Watch party requests")
    }

    fun duration(d: CinemaDuration): String = when (d) {
        CinemaDuration.Film -> tx("Jusqu’à la fin de ce film", "Until the end of this film")
        CinemaDuration.Hour -> tx("Pendant 1 heure", "For 1 hour")
        CinemaDuration.Always -> tx("Toujours (réglage du profil)", "Always (profile setting)")
    }

    /** « 1 h 33 restantes » / « 12 min restantes » (`remainingLabel`). */
    fun remaining(seconds: Double): String {
        val (h, m) = CinemaRules.remaining(seconds) ?: return ""
        return if (h > 0) "$h " + tx("h ${m.toString().padStart(2, '0')} restantes", "h ${m.toString().padStart(2, '0')} left") else "$m " + tx("min restantes", "min left")
    }
}

/**
 * Menu du mode cinéma (`.lp-cinema-menu`, social-player.css) : 440 dp, surface, bord #33303f, rayon 16 ; en-tête titre et
 * interrupteur, « Durée » (boutons radio, verrouillés pendant le mode), « Masquer » (cases sur deux colonnes), note de bas.
 */
@Composable
internal fun CinemaMenu(cinema: PlayerCinema, remainingSec: Double, firstFocus: FocusRequester) {
    val colors = Ls.colors
    val c = cinema.state
    Column(
        Modifier.widthIn(max = 440.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.surface)
            .border(1.dp, Color(0xFF33303F), RoundedCornerShape(16.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f)) {
                LsText(tx("Mode cinéma", "Cinema mode"), style = Ls.type.heroTitle.copy(fontSize = 16.sp, letterSpacing = 0.sp, fontWeight = FontWeight.Bold), color = colors.text)
                LsText(tx("Coupe le social, rien n’est perdu", "Mutes social, nothing is lost"), Modifier.padding(top = 2.dp), style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.dim)
            }
            CinemaSwitch(c.active, firstFocus) { cinema.switch(!c.active) }
        }
        MenuLabel(tx("Durée", "Duration"))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            CinemaDuration.entries.forEach { d ->
                val on = d == c.duration
                MenuOption(CinemaTexts.duration(d), on, enabled = !c.active || on, check = false, trailing = if (d == CinemaDuration.Film) CinemaTexts.remaining(remainingSec) else "") { cinema.duration(d) }
            }
        }
        if (c.active) MenuNote(tx("Pour changer la durée, désactive puis réactive le mode.", "To change the duration, turn the mode off and on again."))
        MenuLabel(tx("Masquer", "Hide"))
        CinemaElement.entries.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEachIndexed { i, e ->
                    Box(Modifier.weight(if (i == 0) 0.95f else 1.05f)) { MenuOption(CinemaTexts.element(e), e in c.hidden, enabled = true, check = true) { cinema.toggle(e) } }
                }
            }
        }
        MenuNote(tx("À la fin du film : un résumé de ce que tu as manqué (messages, notes posées par tes amis pendant ce film).", "At the end of the film: a summary of what you missed (messages, notes your friends posted during this film)."))
    }
}

@Composable
private fun MenuLabel(text: String) {
    LsText(text, style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.66.sp), color = Ls.colors.dim, uppercase = true)
}

@Composable
private fun MenuNote(text: String) {
    LsText(text, style = Ls.type.contLeft.copy(fontSize = 12.sp, lineHeight = 17.sp), color = Ls.colors.dim)
}

/** Interrupteur (`.lp-cm-switch`) : 46 × 26, pastille de 20 qui glisse de 3 à 23 (0,15 s). */
@Composable
private fun CinemaSwitch(on: Boolean, focus: FocusRequester, toggle: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val knob by animateDpAsState(if (on) 23.dp else 3.dp, tween(150), label = "cmKnob")
    val label = if (on) tx("Mode cinéma activé", "Cinema mode on") else tx("Mode cinéma désactivé", "Cinema mode off")
    Box(
        Modifier.size(46.dp, 26.dp).ring(LsRings.control(), 13.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(13.dp)).background(if (on) colors.accent else colors.line3)
            .lsClickable(i, toggle, role = Role.Switch, label = label, focusRequester = focus),
    ) { Box(Modifier.offset(x = knob, y = 3.dp).size(20.dp).clip(CircleShape).background(colors.bg)) }
}

/** Mesures d'une option : case à cocher (`.lp-cm-chk`) ou bouton radio (`.lp-cm-op`). */
internal class OptionStyle(val check: Boolean) {
    val padding = if (check) 6.dp else 10.dp
    val gap = if (check) 8.dp else 12.dp
    val font = if (check) 13.sp else 14.sp
    val role = if (check) Role.Checkbox else Role.RadioButton
    /** Fond : ligne pour le bouton radio choisi, voile au survol, sinon transparent. */
    fun background(on: Boolean, hover: Boolean, line: Color): Color = when {
        on && !check -> line
        hover -> line.copy(alpha = 0.5f)
        else -> Color.Transparent
    }
}

/** Option du menu (`.lp-cm-op`) : 44 dp de haut, rayon 10 ; bouton radio ou case à cocher (`.lp-cm-rd`, `.lp-cm-cb`). */
@Composable
private fun MenuOption(text: String, on: Boolean, enabled: Boolean, check: Boolean, trailing: String = "", onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val st = OptionStyle(check)
    val dim = if (enabled) 1f else 0.5f
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(10.dp)).background(st.background(on, i.state.hoverVisible, colors.line))
            .lsClickable(i, onClick, enabled = enabled, role = st.role, label = text)
            .graphicsLayer { alpha = dim }.padding(horizontal = st.padding),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(st.gap),
    ) {
        OptionMark(check, on)
        LsText(text, Modifier.weight(1f), style = Ls.type.contLeft.copy(fontSize = st.font), color = colors.text, maxLines = 1)
        if (trailing.isNotEmpty()) LsText(trailing, style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.dim, maxLines = 1)
    }
}

@Composable
private fun OptionMark(check: Boolean, on: Boolean) {
    if (check) CheckMark(on) else RadioMark(on)
}

private val MARK_EDGE = Color(0xFF6F6A7D)

@Composable
private fun RadioMark(on: Boolean) {
    Box(Modifier.size(18.dp).clip(CircleShape).border(if (on) 6.dp else 2.dp, if (on) Ls.colors.accent else MARK_EDGE, CircleShape))
}

@Composable
private fun CheckMark(on: Boolean) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(5.dp)
    Box(
        Modifier.size(18.dp).clip(shape).background(if (on) colors.accent else Color.Transparent).border(2.dp, if (on) colors.accent else MARK_EDGE, shape),
        contentAlignment = Alignment.Center,
    ) { if (on) LsText("✓", style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = colors.onAccent) }
}

/** Indicateur discret (`.lp-cinema-ind`) en haut à droite ; il descend sous la barre du haut quand elle est visible. */
@Composable
internal fun BoxScope.CinemaIndicator(active: Boolean, uiShown: Boolean) {
    if (!active) return
    val colors = Ls.colors
    val top by animateDpAsState(if (uiShown) 72.dp else 22.dp, tween(300), label = "cmInd")
    Row(
        Modifier.align(Alignment.TopEnd).padding(top = top, end = 22.dp).height(36.dp).clip(RoundedCornerShape(18.dp))
            .background(colors.bg.copy(alpha = 0.55f)).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        androidx.compose.foundation.Image(LsPlayerIcons.Cinema, null, Modifier.size(15.dp), colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(colors.muted))
        LsText(tx("Mode cinéma", "Cinema mode"), style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.muted, maxLines = 1)
    }
}

/**
 * Carte de chaleur des réactions (`.lp-heat`) au-dessus de la barre : 22 dp, barres séparées de 2, teinte selon la part
 * du maximum ; les tranches à venir sont estompées (anti-spoiler).
 */
@Composable
internal fun HeatStrip(bars: List<HeatBar>, state: State<PlayerState>) {
    if (bars.isEmpty()) return
    val colors = Ls.colors
    val at by remember(bars.size) { derivedStateOf { HeatRules.bucketAt(state.value.positionSec, state.value.durationSec, bars.size) } }
    Row(Modifier.fillMaxWidth().padding(bottom = 4.dp).height(22.dp).graphicsLayer { alpha = 0.85f }, verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        bars.forEachIndexed { i, b ->
            val tint = heatTint(b.level, colors.line3, colors.accent)
            Box(Modifier.weight(1f).height((b.h * 22).coerceAtLeast(2f).dp).graphicsLayer { alpha = if (i > at) 0.4f else 1f }.background(tint))
        }
    }
}

/** Teinte d'une barre (`.lp-heat-b.lv0..3`). */
internal fun heatTint(level: Int, base: Color, accent: Color): Color = when (level) {
    3 -> accent
    2 -> Color(0xFFFF7A5C)
    1 -> Color(0xFF5A4A56)
    else -> base
}
