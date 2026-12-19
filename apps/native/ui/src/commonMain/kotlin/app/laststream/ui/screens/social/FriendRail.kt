package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.Friend
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.RailGroup
import app.laststream.core.model.railGroups
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route

/** Avatars au plus par groupe (`RAIL_MAX` de friendRail.ts). */
private const val RAIL_MAX = 40

/** Largeur du rail d'amis du bureau (`.friend-rail` : 76 px). */
val FRIEND_RAIL_WIDTH = 76.dp

/** Groupes du rail, dans l'ordre du web (regarde, en ligne, hors ligne), vides retirés, 40 avatars au plus chacun. */
fun railSections(groups: Map<RailGroup, List<Friend>>): List<Pair<RailGroup, List<Friend>>> =
    RailGroup.entries.mapNotNull { g -> groups[g]?.takeIf { it.isNotEmpty() }?.let { g to it.take(RAIL_MAX) } }

/** Libellé lu d'un avatar du rail : « Camille (foyer), regarde Dune » (`itemHTML` de friendRail.ts). */
fun railLabel(f: Friend, group: RailGroup, s: SocialStrings): String {
    val state = if (group == RailGroup.Watching) s.watchingNow.lowercase() + " " + (f.watching?.title?.title ?: "")
    else presenceLabel(f.status, s).lowercase()
    return f.displayName + (if (f.household) " (" + s.household.lowercase() + ")" else "") + ", " + state.trim()
}

/**
 * Rail d'amis permanent de l'accueil (friendRail.ts) : bureau et tablette, colonne de 76 dp à droite (bouton d'ajout,
 * puis regarde / en ligne / hors ligne séparés d'un trait, avatars de 44 dp, hors ligne estompés) ; téléphone, rangée
 * d'avatars en haut (`.friend-strip`) quand [horizontal]. Un avatar ouvre la fiche de l'ami, « + » la page Amis.
 */
@Composable
fun FriendRail(modifier: Modifier = Modifier, horizontal: Boolean = false) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val snapshot by graph.social.friends.collectAsState()
    LaunchedEffect(Unit) { runCatching { graph.social.refresh() } }
    val sections = railSections(railGroups(snapshot))
    if (horizontal && sections.isEmpty()) return
    val line = colors.line
    val items: @Composable () -> Unit = {
        AddFriendButton { nav.go(Route.Friends) }
        sections.forEach { (group, friends) ->
            Box(if (horizontal) Modifier.width(1.dp).height(32.dp).background(line) else Modifier.width(32.dp).height(1.dp).background(line))
            friends.forEach { f -> RailAvatar(f, group) { nav.go(Route.FriendProfile(f.pid)) } }
        }
    }
    if (horizontal) {
        Row(
            modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) { items() }
    } else {
        Column(
            modifier.width(FRIEND_RAIL_WIDTH).fillMaxHeight().background(colors.bg)
                .drawBehind { drawLine(line, Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }
                .verticalScroll(rememberScrollState()).padding(vertical = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp),
        ) { items() }
    }
}

@Composable
private fun AddFriendButton(onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val i = rememberLsInteraction()
    val tint = if (i.state.active) colors.text else colors.muted
    val dash = if (i.state.active) colors.muted else colors.inputBorder
    Box(
        Modifier.size(44.dp).ring(LsRings.control(), 22.dp) { if (i.state.ringVisible) 1f else 0f }.clip(CircleShape)
            .drawBehind {
                drawCircle(dash, radius = size.minDimension / 2 - 0.5.dp.toPx(), style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))))
            }
            .lsClickable(i, onClick, label = SocialStrings.current.addFriend),
        contentAlignment = Alignment.Center,
    ) { LsIcon(LsIcons.Plus, tint = tint, size = 20.dp) }
}

@Composable
private fun RailAvatar(f: Friend, group: RailGroup, onClick: () -> Unit) {
    val i = rememberLsInteraction()
    val s = SocialStrings.current
    Box(
        Modifier.size(44.dp).ring(LsRings.control(), 22.dp) { if (i.state.ringVisible) 1f else 0f }
            .semantics { contentDescription = railLabel(f, group, s) }
            .lsClickable(i, onClick, label = railLabel(f, group, s)),
    ) {
        FriendAvatar(
            f.displayName, f.avatarColor, 44.dp,
            Modifier.alpha(if (group == RailGroup.Offline) 0.55f else 1f),
            status = if (group == RailGroup.Offline) PresenceStatus.Offline else f.status,
            avatar = f.avatar, watchDot = group == RailGroup.Watching,
        )
    }
}
