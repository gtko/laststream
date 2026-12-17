package app.laststream.ui.screens.social.party

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.PartyEnd
import app.laststream.core.repo.PartySession
import app.laststream.core.model.expectedPosition
import app.laststream.core.model.partyEndOfRefusal
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.rememberFocusMemory

/**
 * Salon de watch party (party/, partylobby.ts) : rejoint le salon (`POST /party/:id/join` puis WebSocket), salle d'attente
 * (participants et préparation, discussion, réactions, invitations, compte à rebours de l'hôte), puis lecture synchronisée
 * dans le lecteur natif quand la séance démarre. Quitter la page quitte le salon.
 */
@Composable
fun PartyScreen(roomId: String) {
    val graph = LocalAppGraph.current
    var session by remember { mutableStateOf<PartySession?>(null) }
    var refused by remember { mutableStateOf<PartyEnd?>(null) }
    LaunchedEffect(roomId) {
        graph.party.openSession(roomId)
            .onSuccess { session = it }
            .onFailure { refused = partyEndOfRefusal((it as? ApiException)?.code) ?: PartyEnd.Failed }
    }
    DisposableEffect(roomId) { onDispose { session?.leave() } }
    val s = session
    when {
        refused != null -> PartyEnded(refused!!)
        s == null -> PartyEnded(null)
        else -> PartyRoomView(s)
    }
}

/** Salle d'attente ou lecture, selon l'état du salon. */
@Composable
private fun PartyRoomView(session: PartySession) {
    val state by session.state.collectAsState()
    var watching by rememberSaveable { mutableStateOf(false) }
    val end = state.end
    val room = state.room
    val playback = state.playback
    // La séance a démarré (lecture en cours ou déjà avancée) : on rejoint la lecture sans attendre.
    LaunchedEffect(playback?.playing, state.countdownAt) {
        if (playback != null && (playback.playing || playback.pos > 0.0) && state.countdownAt == null) watching = true
    }
    when {
        end != null -> PartyEnded(end)
        watching && room != null && playback != null -> {
            val request = remember(room.id, room.media, room.title) { playRequestOf(room, expectedPosition(playback, session.serverNow())) }
            if (request == null) PartyEnded(PartyEnd.Failed) else PartyPlayer(session, request)
        }
        else -> PartyLobby(session, state, onWatch = { watching = true })
    }
}

/** Fin de séance ou connexion en cours ([end] null) : message centré et « Retour ». */
@Composable
fun PartyEnded(end: PartyEnd?) {
    val s = SocialStrings.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val memory = rememberFocusMemory()
    val back = remember { FocusRequester() }
    RestoreFocus(memory) { if (end != null) back else null }
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 520.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            LsText(s.watchParty, style = type.eyebrow, color = colors.dim, uppercase = true)
            LsText(if (end == null) s.connecting else endText(end, s), style = type.sectionTitle, align = TextAlign.Center)
            if (end != null) LsButton(app.laststream.core.i18n.Strings.current.back, { nav.back() }, focusRequester = back)
        }
    }
}
