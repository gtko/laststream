package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.Friend
import app.laststream.core.model.NoteTarget
import app.laststream.core.model.PresenceStatus
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.social.hexColor

/** Ami qui regarde le même titre, à sa position (`WatchPeer` de playbackSocial.ts). */
internal data class WatchPeer(val pid: String, val name: String, val color: String, val pos: Double)

/** Puce « Un ami regarde aussi » (`friendsWatching`, `setFriendChip` du web) : logique pure, testée. */
internal object WatchChipLogic {
    /** Amis et foyer en ligne sur le même film ou le même épisode, avec une position connue (bornée à la durée). */
    fun peers(circle: List<Friend>, target: NoteTarget?, durationSec: Double): List<WatchPeer> {
        if (target == null) return emptyList()
        return circle.mapNotNull { f ->
            val w = f.watching ?: return@mapNotNull null
            val pos = w.positionSec?.takeIf { it.isFinite() } ?: return@mapNotNull null
            val same = w.title.id == target.tmdbId && w.season == target.season && w.episode == target.episode
            if (!same || f.status == PresenceStatus.Offline) return@mapNotNull null
            val dur = w.durationSec ?: durationSec
            WatchPeer(f.pid, f.displayName, f.avatarColor, (if (dur > 0) minOf(pos, dur) else pos).coerceAtLeast(0.0))
        }.distinctBy { it.pid }
    }

    /** « Camille regarde aussi · » / « Camille et 2 autres regardent aussi · ». */
    fun text(name: String, more: Int): String = when {
        more <= 0 -> tx("$name regarde aussi ·", "$name is watching too ·")
        else -> tx("$name et $more ${if (more > 1) "autres" else "autre"} regardent aussi ·", "$name and $more ${if (more > 1) "others" else "other"} are watching too ·")
    }

    fun initial(name: String): String = name.trim().take(1).uppercase().ifEmpty { "?" }
}

/**
 * Puce « regarde aussi » (`.lp-watchchip`) : en haut à droite avec la barre du haut (72 dp, 116 sous l'indicateur du mode
 * cinéma), avatar 30 dp, « X regarde aussi · 1:12:20 » et « Se caler sur elle ».
 */
@Composable
internal fun BoxScope.WatchChip(peers: List<WatchPeer>, uiShown: Boolean, belowIndicator: Boolean, onCatchUp: (WatchPeer) -> Unit) {
    val colors = Ls.colors
    val f = peers.firstOrNull()
    val top by animateDpAsState(if (belowIndicator) 116.dp else 72.dp, tween(250), label = "wcTop")
    AnimatedVisibility(f != null && uiShown, Modifier.align(Alignment.TopEnd).padding(top = top, end = 22.dp), enter = fadeIn(tween(300)), exit = fadeOut(tween(300))) {
        val p = f ?: return@AnimatedVisibility
        val shape = RoundedCornerShape(12.dp)
        Row(
            Modifier.height(44.dp).clip(shape).background(colors.surface.copy(alpha = 0.88f)).border(1.dp, Color(0xFF33303F), shape).padding(start = 8.dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.size(30.dp).clip(RoundedCornerShape(8.dp)).background(hexColor(p.color)), contentAlignment = Alignment.Center) {
                LsText(WatchChipLogic.initial(p.name), style = Ls.type.heroTitle.copy(fontSize = 13.sp, letterSpacing = 0.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia)
            }
            LsText(WatchChipLogic.text(p.name, peers.size - 1), style = Ls.type.contLeft.copy(fontSize = 13.sp), color = colors.text, maxLines = 1)
            LsText(EndTime.clock(p.pos), style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
            CatchUpButton(p, onCatchUp)
        }
    }
}

/** Puce branchée sur la séance : amis du cercle, durée lue, « Se caler sur elle » saute à leur position. */
@Composable
internal fun BoxScope.WatchChipLayer(notes: PlayerNotes, ps: State<PlayerState>, uiShown: Boolean, onSeek: (Double) -> Unit, toast: (String) -> Unit) {
    val friends by notes.friends.collectAsState()
    val peers by remember(friends) { derivedStateOf { notes.watchers(friends.circle, ps.value.durationSec) } }
    WatchChip(peers, uiShown, notes.cinema.active) { p ->
        onSeek(p.pos)
        toast(tx("Calé sur ${p.name}", "Caught up with ${p.name}"))
    }
}

@Composable
private fun CatchUpButton(p: WatchPeer, onCatchUp: (WatchPeer) -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    LsText(
        tx("Se caler sur elle", "Catch up"),
        Modifier.ring(LsRings.control(), 9.dp) { if (i.state.ringVisible) 1f else 0f }.clip(RoundedCornerShape(9.dp)).background(colors.accent)
            .lsClickable(i, { onCatchUp(p) }, label = tx("Se caler sur ${p.name} à ${EndTime.clock(p.pos)}", "Catch up with ${p.name} at ${EndTime.clock(p.pos)}"))
            .padding(horizontal = 10.dp, vertical = 8.dp),
        style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.onAccent, maxLines = 1,
    )
}
