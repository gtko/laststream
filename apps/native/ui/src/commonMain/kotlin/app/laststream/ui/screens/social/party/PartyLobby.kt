package app.laststream.ui.screens.social.party

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.COUNTDOWN_DEFAULT_SEC
import app.laststream.core.model.MediaType
import app.laststream.core.model.PARTY_REACTIONS
import app.laststream.core.model.PartyChatLine
import app.laststream.core.model.PartyParticipant
import app.laststream.core.model.PartyState
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.cleanChat
import app.laststream.core.model.friendsOrder
import app.laststream.core.repo.PartySession
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.social.FriendAvatar
import app.laststream.ui.screens.social.SocialField
import app.laststream.ui.screens.social.clockOf
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** Lignes de discussion montrées dans la salle d'attente. */
private const val LOBBY_CHAT_LINES = 40

/** Réactions proposées sous la discussion. */
private const val LOBBY_REACTIONS = 8

/**
 * Salle d'attente (partyLobbyView.ts) : en-tête « Watch party · salon d'attente », titre, état de la connexion, compte à
 * rebours ; participants et leur préparation ; discussion et réactions ; Prêt !, Lancer (hôte), Rejoindre la lecture,
 * Inviter, Quitter ou Fermer le salon (hôte).
 */
@Composable
fun PartyLobby(session: PartySession, state: PartyState, onWatch: () -> Unit) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    var inviteOpen by remember { mutableStateOf(false) }
    var pickerOpen by remember { mutableStateOf(false) }
    var serverNow by remember { mutableLongStateOf(session.serverNow()) }
    LaunchedEffect(state.countdownAt) {
        val at = state.countdownAt ?: return@LaunchedEffect
        while (session.serverNow() < at) {
            serverNow = session.serverNow()
            delay(250)
        }
        onWatch()
    }
    RestoreFocus(memory) { memory.requester("lobby:ready") }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(start = metrics.gutter, end = metrics.gutter, top = insets.top + 32.dp, bottom = insets.bottom + 48.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        LobbyHeader(state, countdownLeft(state.countdownAt, serverNow))
        LobbyActions(session, state, memory, onWatch, onInvite = { inviteOpen = true }, onPickTitle = { pickerOpen = true })
        QuickInviteCard(state.roomId)
        if (metrics.isMobile) {
            ParticipantsCard(state)
            ChatCard(session, state)
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                Column(Modifier.weight(1f)) { ParticipantsCard(state) }
                Column(Modifier.weight(1.3f)) { ChatCard(session, state) }
            }
        }
        LsText(s.sharedPlayback, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
    }
    InviteDialog(inviteOpen, state.roomId, onDismiss = { inviteOpen = false })
    LobbyTitlePickerDialog(pickerOpen, onDismiss = { pickerOpen = false }) { chosen ->
        session.changeTitle(chosen, if (chosen.type == MediaType.Series) 1 else null, if (chosen.type == MediaType.Series) 1 else null)
        pickerOpen = false
    }
}

@Composable
private fun LobbyHeader(state: PartyState, left: Int?) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(s.waitingRoom, style = type.eyebrow, color = colors.accent, uppercase = true)
        LsText(state.room?.title ?: s.watchParty, style = type.pageTitle, maxLines = 2)
        LsText(s.eachOwnSource, style = type.body15, color = colors.soft)
        linkText(state.link, s).takeIf { it.isNotEmpty() }?.let { LsText(it, style = type.bodySmall, color = colors.dim) }
        when {
            left != null -> LsText(fill(s.departIn, "left" to left), style = type.sectionTitle, color = colors.accent)
            state.waitingFor.isNotEmpty() -> LsText(fill(s.waitingFor, "v" to state.waitingFor.joinToString(", ")), style = type.bodySmall, color = colors.dim)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LobbyActions(
    session: PartySession,
    state: PartyState,
    memory: app.laststream.ui.shell.FocusMemory,
    onWatch: () -> Unit,
    onInvite: () -> Unit,
    onPickTitle: () -> Unit,
) {
    val s = SocialStrings.current
    val ready = state.participants.firstOrNull { it.name == state.me }?.ready == true
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsButton(
            if (ready) s.notReady else s.iAmReady, { session.setReady(!ready) }, Modifier.focusKey(memory, "lobby:ready"),
            kind = if (ready) LsButtonKind.Ghost else LsButtonKind.Primary, icon = if (ready) null else LsIcons.Check,
        )
        if (state.amHost) HostLaunchButtons(session, memory, onPickTitle)
        LsButton(s.joinPlayback, onWatch, Modifier.focusKey(memory, "lobby:watch"), kind = LsButtonKind.Ghost, icon = LsIcons.Play)
        LsButton(s.invite, onInvite, Modifier.focusKey(memory, "lobby:invite"), kind = LsButtonKind.Ghost, icon = LsIcons.Share)
        LobbyExitButton(state, memory)
    }
    if (!state.amHost) {
        val host = state.participants.firstOrNull { it.host }?.name ?: s.theHost
        LsText(fill(s.waitingStart, "v" to host), style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
    }
}

@Composable
private fun HostLaunchButtons(session: PartySession, memory: app.laststream.ui.shell.FocusMemory, onPickTitle: () -> Unit) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    LsButton(fill(s.launchIn, "sec" to COUNTDOWN_DEFAULT_SEC), { session.start(COUNTDOWN_DEFAULT_SEC) }, Modifier.focusKey(memory, "lobby:start"), icon = LsIcons.Play)
    LsButton(fs.changeTitle, onPickTitle, Modifier.focusKey(memory, "lobby:title"), kind = LsButtonKind.Ghost, icon = LsIcons.Film)
}

@Composable
private fun LobbyExitButton(state: PartyState, memory: app.laststream.ui.shell.FocusMemory) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val scope = rememberCoroutineScope()
    if (state.amHost) {
        LsButton(s.closeRoom, { scope.launch { graph.party.endRoom(state.roomId); nav.back() } }, Modifier.focusKey(memory, "lobby:close"), kind = LsButtonKind.Ghost)
    } else {
        LsButton(s.leaveRoom, { nav.back() }, Modifier.focusKey(memory, "lobby:leave"), kind = LsButtonKind.Ghost, icon = LsIcons.Back)
    }
}

/** Invitation d'amis en 1 clic directement depuis le lobby. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickInviteCard(roomId: String) {
    val fs = ForumStrings.current
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val snapshot by graph.social.friends.collectAsState()
    val friends = friendsOrder(snapshot).take(8)
    var sent by remember(roomId) { mutableStateOf(setOf<String>()) }
    if (friends.isEmpty()) return
    LobbyCard(fs.quickInvite) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            friends.forEach { f ->
                val done = f.pid in sent
                LsChip(if (done) "${f.displayName} · ${fs.invited}" else f.displayName, done, {
                    if (!done) scope.launch { graph.party.inviteFriend(roomId, f.pid).onSuccess { sent = sent + f.pid } }
                })
            }
        }
    }
}

/** Sélecteur de titre directement depuis le lobby (hôte). */
@Composable
private fun LobbyTitlePickerDialog(visible: Boolean, onDismiss: () -> Unit, onSelect: (TitleSummary) -> Unit) {
    val fs = ForumStrings.current
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val query = rememberTextFieldState()
    var results by remember(visible) { mutableStateOf<List<TitleSummary>>(emptyList()) }
    LaunchedEffect(visible) {
        if (!visible) return@LaunchedEffect
        snapshotFlow { query.text.toString().trim() }.collectLatest { q ->
            val fetched = runCatching { if (q.length < 2) graph.catalog.trending().take(6) else graph.catalog.search(q).take(8) }
            results = fetched.getOrDefault(emptyList())
        }
    }
    LsDialog(visible, onDismiss, title = fs.changeTitle, maxWidth = 560.dp) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(query, s.searchTitle, Modifier.fillMaxWidth())
            if (results.isEmpty()) LsText(s.noResult, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
            results.forEach { t -> LobbyTitleOptionRow(t) { onSelect(t) } }
        }
    }
}

@Composable
private fun LobbyTitleOptionRow(title: TitleSummary, onClick: () -> Unit) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard(onClick, Modifier.fillMaxWidth(), contentDescription = title.title) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                .background(if (active) colors.surface2 else colors.surface).padding(10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsText(title.title, Modifier.weight(1f), style = type.cardTitle, maxLines = 1)
            LsText(if (title.type == MediaType.Series) s.seriesLabel else s.filmLabel, style = type.cardMeta, color = colors.dim)
        }
    }
}

/** Carte encadrée de la salle d'attente (`.pl-card`). */
@Composable
private fun LobbyCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(title, style = LocalLsType.current.cardTitle.copy(fontFamily = LocalLsType.current.title, fontSize = 16.sp))
        content()
    }
}

@Composable
private fun ParticipantsCard(state: PartyState) {
    val s = SocialStrings.current
    val max = state.room?.maxParticipants ?: 20
    LobbyCard(fill(s.participantsN, "length" to state.participants.size, "max" to max)) {
        LsText(readyLine(state.participants, s), style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
        state.participants.forEach { ParticipantRow(it, it.name == state.me) }
    }
}

@Composable
private fun ParticipantRow(p: PartyParticipant, me: Boolean) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        FriendAvatar(p.name, p.avatarColor, 36.dp, live = p.ready)
        Column(Modifier.weight(1f)) {
            LsText(participantLabel(p, me, s), style = type.cardTitle, maxLines = 1)
            LsText(prepText(p, s), style = type.cardMeta, color = if (p.ready) colors.accent else colors.dim, maxLines = 1)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChatCard(session: PartySession, state: PartyState) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val draft = rememberTextFieldState()
    val send = {
        cleanChat(draft.text.toString())?.let { session.sendChat(it); draft.clearText() }
        Unit
    }
    LobbyCard(s.discussion) {
        val lines = state.chat.takeLast(LOBBY_CHAT_LINES)
        if (lines.isEmpty()) LsText(s.noMessage, style = type.bodySmall, color = colors.dim)
        lines.forEach { ChatLineView(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(draft, s.writeToRoom, Modifier.weight(1f), onSubmit = send)
            LsButton(s.send, send, size = LsButtonSize.Regular)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PARTY_REACTIONS.take(LOBBY_REACTIONS).forEach { e -> LsChip(e, false, { session.react(e) }) }
        }
    }
}

@Composable
internal fun ChatLineView(line: PartyChatLine, onMedia: Boolean = false) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(Modifier.widthIn(max = 640.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(line.from, style = type.cardTitle.copy(fontSize = 13.sp), color = if (onMedia) colors.onMedia else colors.text, maxLines = 1)
        LsText(line.text, Modifier.weight(1f, fill = false), style = type.bodySmall, color = if (onMedia) colors.onMedia.copy(alpha = 0.85f) else colors.soft)
        line.pos?.let { LsText(clockOf(it), style = type.cardMeta, color = colors.dim) }
    }
}
