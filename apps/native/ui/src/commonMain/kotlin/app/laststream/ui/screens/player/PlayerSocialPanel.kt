package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.MediaType
import app.laststream.core.model.NewParty
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PartyVisibility
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PresenceStatus
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Logique pure du panneau social du lecteur (« Avec qui ? », soirées, envoi à un ami). */
object PlayerSocialLogic {
    /** Amis en ligne qui regardent exactement le même film ou épisode. */
    fun friendsWatching(snapshot: FriendsSnapshot, req: PlayRequest): List<Friend> =
        snapshot.circle.filter { f ->
            val w = f.watching ?: return@filter false
            if (f.status == PresenceStatus.Offline || w.title.id != req.title.id) return@filter false
            req.title.type != MediaType.Series || (w.season == req.season && w.episode == req.episode)
        }

    /** Amis triés pour l'affichage : en ligne d'abord, puis favoris, puis ordre alphabétique. */
    fun orderedFriends(snapshot: FriendsSnapshot): List<Friend> =
        snapshot.circle.sortedWith(
            compareBy<Friend> { it.status == PresenceStatus.Offline }
                .thenByDescending { it.favorite }
                .thenBy { it.displayName.lowercase() },
        )

    /** Salons ouverts correspondant à ce titre et disposant encore de places. */
    fun roomsForTitle(rooms: List<PartyRoom>, req: PlayRequest): List<PartyRoom> =
        rooms.filter { room ->
            room.hasRoom && (
                room.media.tmdbId == req.title.id ||
                    room.title.equals(req.title.title, ignoreCase = true)
                )
        }

    /** Message prêt à envoyer à un ami (titre, épisode éventuel, instant, chemin de clip éventuel). */
    fun shareMessage(req: PlayRequest, posSec: Double, clipPath: String? = null, french: Boolean = true): String {
        val ep = if (req.season != null && req.episode != null) {
            " (S${req.season} · ${if (french) "É" else "E"}${req.episode})"
        } else ""
        val clock = EndTime.clock(posSec.coerceAtLeast(0.0))
        val base = if (french) {
            "Regarde « ${req.title.title} »$ep à $clock"
        } else {
            "Watch “${req.title.title}”$ep at $clock"
        }
        val cleanClip = clipPath?.takeIf { it.isNotBlank() } ?: return base
        return if (french) "$base · Extrait : $cleanClip" else "$base · Clip: $cleanClip"
    }
}

/** Panneau Social intégré au lecteur : amis sur ce titre, watch party et envoi à un ami. */
@Composable
internal fun SocialPanel(ctx: PanelContext) {
    val social = ctx.session.graph.social
    val party = ctx.session.graph.party
    val req = ctx.session.request
    val snapshot by social.friends.collectAsState()
    var rooms by remember(req) { mutableStateOf<List<PartyRoom>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(req) {
        runCatching { social.refresh() }
        rooms = PlayerSocialLogic.roomsForTitle(runCatching { party.publicRooms() }.getOrDefault(emptyList()), req)
    }

    val friends = remember(snapshot) { PlayerSocialLogic.orderedFriends(snapshot) }
    val watching = remember(snapshot, req) { PlayerSocialLogic.friendsWatching(snapshot, req) }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (watching.isNotEmpty()) WatchingNowSection(watching, ctx)
        PartySection(
            rooms, busy,
            onCreate = {
                busy = true
                launchPartyRoom(ctx) { busy = false }
            },
            onJoin = { room -> ctx.openParty(room.id) },
        )
        SendToFriendSection(friends, ctx)
    }
}

/** Crée le salon puis l'ouvre : la page de la soirée invite les amis et tient les lecteurs synchronisés. */
private fun launchPartyRoom(ctx: PanelContext, onDone: () -> Unit) {
    val req = ctx.session.request
    ctx.session.scope.launch {
        ctx.session.graph.party.createRoom(NewParty(req.title, PartyVisibility.Private, req.season, req.episode))
            .onSuccess { onDone(); ctx.openParty(it.id) }
            .onFailure { ctx.toast(tx("Impossible de lancer la soirée.", "Could not start the party.")); onDone() }
    }
}

@Composable
private fun WatchingNowSection(watching: List<Friend>, ctx: PanelContext) {
    PanelHeading(tx("Regardent aussi ce titre", "Also watching this title"))
    watching.forEach { f ->
        val pos = f.watching?.positionSec
        val detail = pos?.let { tx("À ${EndTime.clock(it)} · Se caler", "At ${EndTime.clock(it)} · Catch up") }
        PanelOption(f.displayName, detail, false, {
            if (pos != null) {
                ctx.session.engine.seek(pos)
                ctx.toast(tx("Calé sur ${f.displayName}", "Synced to ${f.displayName}"))
                ctx.close()
            }
        })
    }
}

@Composable
private fun PartySection(rooms: List<PartyRoom>, busy: Boolean, onCreate: () -> Unit, onJoin: (PartyRoom) -> Unit) {
    PanelHeading(tx("Soirée (Watch Party)", "Watch Party"))
    Column(Modifier.padding(horizontal = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsButton(tx("Lancer une soirée", "Start a watch party"), onCreate, enabled = !busy, size = LsButtonSize.Small)
    }
    rooms.forEach { r -> PanelOption(r.title, "${r.host} · ${r.participants}/${r.maxParticipants}", false, { onJoin(r) }) }
}

@Composable
private fun SendToFriendSection(friends: List<Friend>, ctx: PanelContext) {
    if (friends.isEmpty()) return
    PanelHeading(tx("Envoyer ce titre à un ami", "Send this title to a friend"))
    val french = tx("fr", "en") == "fr"
    friends.take(8).forEach { f ->
        val status = if (f.status == PresenceStatus.Offline) tx("Hors ligne", "Offline") else tx("En ligne", "Online")
        PanelOption(f.displayName, status, false, {
            ctx.session.scope.launch {
                val msg = PlayerSocialLogic.shareMessage(ctx.session.request, ctx.state.value.positionSec, french = french)
                ctx.session.graph.social.messages.sendMessage("dm:${f.pid}", msg)
                    .onSuccess { ctx.toast(tx("Envoyé à ${f.displayName}", "Sent to ${f.displayName}")) }
                    .onFailure { ctx.toast(tx("Envoi impossible.", "Could not send message.")) }
            }
        })
    }
}
