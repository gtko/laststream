package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.FriendNote
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.social.SocialField
import app.laststream.ui.screens.social.hexColor

/**
 * Marqueurs des réactions sur la barre (`.lp-note`, social-player.css) : pastille de 14 dp à la couleur de l'auteur, 18 dp
 * avec le nombre pour un groupe ; estompée au-delà de la position (anti-spoiler).
 */
@Composable
internal fun BoxScope.NoteMarkers(notes: () -> List<FriendNote>, state: State<PlayerState>, widthPx: Float) {
    val list = notes()
    if (list.isEmpty()) return
    val dur by remember { derivedStateOf { state.value.durationSec } }
    val pos by remember { derivedStateOf { state.value.positionSec.toLong() } }
    val clusters = remember(list, dur) { NotesLogic.clusters(list, dur) }
    val density = LocalDensity.current
    val colors = Ls.colors
    clusters.forEach { c ->
        val multi = c.notes.size > 1
        val d = if (multi) 18.dp else 14.dp
        val half = with(density) { d.toPx() / 2 }
        val future = c.notes.first().positionSec > pos
        Box(
            Modifier.align(Alignment.CenterStart)
                .offset { IntOffset((widthPx * c.at - half).toInt(), with(density) { (-3).dp.roundToPx() } - 0) }
                .size(d).graphicsLayer { alpha = if (future) 0.45f else 1f }
                .clip(CircleShape).background(hexColor(c.notes.first().authorColor)).border(2.dp, colors.bg, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (multi) LsText("${c.notes.size}", style = Ls.type.contLeft.copy(fontSize = 10.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia, maxLines = 1)
        }
    }
}

/** Notes franchies (`.lp-nf-box`) : bulle « Camille · texte » ou grand emoji qui monte et s'efface (4 s). */
@Composable
internal fun BoxScope.NoteFlash(flash: List<FriendNote>, barH: androidx.compose.ui.unit.Dp) {
    val colors = Ls.colors
    AnimatedVisibility(
        flash.isNotEmpty(),
        Modifier.align(Alignment.BottomStart).padding(bottom = barH + 40.dp).fillMaxWidth(0.39f).padding(start = 0.dp),
        enter = fadeIn(tween(400)) + slideInVertically(tween(400)) { it / 3 },
        exit = fadeOut(tween(600)) + slideOutVertically(tween(600)) { -it },
    ) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            flash.forEach { n ->
                Row(
                    Modifier.clip(RoundedCornerShape(12.dp)).background(colors.surface.copy(alpha = 0.92f)).border(1.dp, colors.line2, RoundedCornerShape(12.dp))
                        .padding(start = 8.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(hexColor(n.authorColor)), contentAlignment = Alignment.Center) {
                        LsText(n.authorName.take(1).uppercase(), style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia)
                    }
                    LsText(n.authorName, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                    LsText("·", style = Ls.type.body15, color = colors.soft)
                    LsText(n.body, style = if (n.emoji) Ls.type.body15.copy(fontSize = 28.sp) else Ls.type.body15.copy(fontSize = 14.sp), color = colors.text, maxLines = 2)
                }
            }
        }
    }
}

/**
 * Popover « Réagir ici » (`.lp-react`, notesView.ts) : « Réagir à 12:34 · Visible : amis », emojis rapides et « + »,
 * note texte (140 caractères) et « Poser », case « Aussi envoyer à … en message » quand un ami regarde le même titre.
 */
@Composable
internal fun ReactPopover(notes: PlayerNotes, posSec: Double, firstFocus: FocusRequester, onDone: (String?) -> Unit) {
    val colors = Ls.colors
    var more by remember { mutableStateOf(false) }
    var also by remember { mutableStateOf(false) }
    val friend = remember { notes.watchingFriend() }
    val field = rememberTextFieldState()
    val send = { emoji: Boolean, body: String ->
        notes.post(posSec, emoji, body, friend?.pid?.takeIf { also }) { ok -> onDone(reactError(ok)) }
    }
    Column(
        Modifier.width(380.dp).clip(RoundedCornerShape(16.dp)).background(colors.surface).border(1.dp, colors.line2, RoundedCornerShape(16.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            LsText(tx("Réagir à ", "React at ") + EndTime.clock(posSec), style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.dim)
            LsText(tx("Visible : amis", "Visible: friends"), style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.dim)
        }
        EmojiRow(NotesLogic.QUICK, firstFocus, { send(true, it) }) {
            EmojiKey(if (more) "−" else "+", label = tx("Plus d’emojis", "More emojis")) { more = !more }
        }
        if (more) EmojiRow(NotesLogic.MORE, null, { send(true, it) })
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val text = field.text.toString()
            val ok = NotesLogic.canPost(text)
            SocialField(field, tx("Une note à ce moment… (140)", "A note at this moment… (140)"), Modifier.weight(1f)) { if (ok) send(false, text) }
            SendKey(tx("Poser", "Post"), ok) { send(false, text) }
        }
        friend?.let { f -> AlsoSend(f.displayName, also) { also = !also } }
    }
}

/** Message d'échec de la pose, null si posée. */
internal fun reactError(ok: Boolean): String? = if (ok) null else tx("La réaction n’a pas pu être posée.", "Couldn’t post the reaction.")

@Composable
private fun EmojiRow(emojis: List<String>, first: FocusRequester?, onPick: (String) -> Unit, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        emojis.forEachIndexed { i, e -> EmojiKey(e, first.takeIf { i == 0 }) { onPick(e) } }
        trailing()
    }
}

/** Case « Aussi envoyer à … en message ». */
@Composable
private fun AlsoSend(name: String, on: Boolean, toggle: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val box = if (on) colors.accent else colors.surface
    val edge = if (on) colors.accent else colors.dim
    Row(
        Modifier.ring(LsRings.control(), 6.dp) { if (i.state.ringVisible) 1f else 0f }.lsClickable(i, toggle, label = name),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(16.dp).clip(RoundedCornerShape(4.dp)).background(box).border(2.dp, edge, RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) {
            if (on) LsText("✓", style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold), color = colors.onAccent)
        }
        LsText(tx("Aussi envoyer à $name en message", "Also send to $name as a message"), style = Ls.type.contLeft.copy(fontSize = 12.sp), color = colors.muted)
    }
}

/** Taille du glyphe d'une touche : grand pour un emoji, plus petit pour « + » et « − ». */
internal fun emojiKeySize(e: String): Int = if (e == "+" || e == "−" || e.firstOrNull()?.isLetterOrDigit() != false) 16 else 22

@Composable
private fun EmojiKey(e: String, focus: FocusRequester? = null, label: String = e, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    Box(
        Modifier.size(40.dp).ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(10.dp)).background(if (i.state.hoverVisible || i.state.ringVisible) colors.line2 else colors.line)
            .lsClickable(i, onClick, label = label, focusRequester = focus),
        contentAlignment = Alignment.Center,
    ) { LsText(e, style = Ls.type.body15.copy(fontSize = emojiKeySize(e).sp), color = colors.muted) }
}

@Composable
private fun SendKey(text: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    LsText(
        text,
        Modifier.ring(LsRings.control(), 10.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(10.dp)).background(colors.accent.copy(alpha = if (enabled) 1f else 0.45f))
            .lsClickable(i, { if (enabled) onClick() }, label = text).padding(horizontal = 12.dp, vertical = 10.dp),
        style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.onAccent, maxLines = 1,
    )
}
