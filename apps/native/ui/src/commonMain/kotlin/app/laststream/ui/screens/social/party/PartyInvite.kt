package app.laststream.ui.screens.social.party

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.friendsOrder
import app.laststream.core.model.guestLinkOf
import app.laststream.core.model.partyLinkOf
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.QrImage
import kotlinx.coroutines.launch

/**
 * « Inviter » (partyfriends.ts, partypanel.ts) : QR code du lien d'invité à scanner avec un téléphone, le lien en clair, et
 * les amis à inviter d'un geste (une invitation chacun, envoyée en message privé par le serveur).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun InviteDialog(visible: Boolean, roomId: String, onDismiss: () -> Unit) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    var link by remember(roomId) { mutableStateOf<String?>(null) }
    var sent by remember(roomId) { mutableStateOf(setOf<String>()) }
    var note by remember { mutableStateOf<String?>(null) }
    val snapshot by graph.social.friends.collectAsState()
    LaunchedEffect(visible, roomId) {
        if (!visible || link != null) return@LaunchedEffect
        val base = graph.party.shareBase
        link = graph.party.createInviteLink(roomId).map { guestLinkOf(base, roomId, it) }.getOrDefault(partyLinkOf(base, roomId))
    }
    LsDialog(visible, onDismiss, title = s.inviteFriends, maxWidth = 600.dp) {
        InviteQr(link)
        InviteFriendsList(friendsOrder(snapshot), sent, note) { pid ->
            scope.launch {
                graph.party.inviteFriend(roomId, pid)
                    .onSuccess { sent = sent + pid; note = s.inviteSent }
                    .onFailure { note = s.inviteFailed }
            }
        }
    }
}

/** QR code du lien d'invité et le lien en clair. */
@Composable
private fun InviteQr(link: String?) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(180.dp), contentAlignment = Alignment.Center) {
            if (link == null) LsText(s.preparingQr, style = type.bodySmall, color = colors.dim) else QrImage(link, s.qrLabel, Modifier.size(180.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(s.scanToJoin, style = type.cardTitle)
            LsText(s.roomLink, style = type.chip, color = colors.soft)
            LsText(link ?: "…", style = type.bodySmall, color = colors.dim, maxLines = 3)
        }
    }
}

/** Amis à inviter d'un geste ; ceux déjà invités restent cochés. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun InviteFriendsList(friends: List<app.laststream.core.model.Friend>, sent: Set<String>, note: String?, onInvite: (String) -> Unit) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(s.friends, style = type.chip, color = colors.soft)
        if (friends.isEmpty()) LsText(s.noFriends, style = type.bodySmall, color = colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            friends.forEach { f -> LsChip(f.displayName, f.pid in sent, { if (f.pid !in sent) onInvite(f.pid) }) }
        }
        note?.let { LsText(it, style = type.bodySmall, color = colors.dim) }
    }
}
