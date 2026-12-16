package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ChatMessage
import app.laststream.core.model.MessageKind
import app.laststream.core.model.cleanMessage
import app.laststream.core.model.peerOfConv
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Aperçu d'un message dans la liste des discussions (socialConvList.ts) : texte, titre partagé ou invitation. */
fun messagePreview(m: ChatMessage, s: SocialStrings): String = when (m.kind) {
    MessageKind.Party -> m.partyTitle?.let { "${s.watchParty} · $it" } ?: s.watchParty
    MessageKind.Title, MessageKind.Moment -> m.title?.title?.let { "${s.sharedTitle} · $it" } ?: m.body
    else -> m.body
}

/**
 * Fil d'une discussion (socialConvThread.ts) : messages du plus ancien au plus récent (les miens à droite en accent),
 * invitation de salon avec « Rejoindre », titre partagé qui ouvre sa fiche ; champ et « Envoyer » en bas. Ouvrir la
 * discussion la marque lue.
 */
@Composable
fun ConversationScreen(conv: String, title: String) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val memory = rememberFocusMemory()
    val snapshot by graph.social.friends.collectAsState()
    val peer = peerOfConv(conv)?.let { pid -> snapshot.circle.firstOrNull { it.pid == pid } }
    var messages by remember { mutableStateOf<List<ChatMessage>?>(null) }
    var failed by remember { mutableStateOf(false) }
    val draft = rememberTextFieldState()
    val list = rememberLazyListState()
    LaunchedEffect(conv) {
        val r = runCatching { graph.social.messages.messages(conv) }
        failed = r.isFailure
        messages = r.getOrDefault(emptyList())
        graph.social.messages.markRead(conv)
    }
    LaunchedEffect(messages?.size) { messages?.let { if (it.isNotEmpty()) list.scrollToItem(it.lastIndex) } }
    RestoreFocus(memory) { memory.requester("conv:field") }
    val send = {
        cleanMessage(draft.text.toString())?.let { text ->
            draft.clearText()
            scope.launch { graph.social.messages.sendMessage(conv, text).onSuccess { messages = messages.orEmpty() + it } }
        }
        Unit
    }
    Column(
        Modifier.fillMaxSize().onSocialBack { nav.back() }
            .padding(start = metrics.gutter, end = metrics.gutter, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 24.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialBackButton({ nav.back() }, Modifier.focusKey(memory, "conv:back"))
            if (peer != null) FriendAvatar(peer.displayName, peer.avatarColor, 40.dp, status = peer.status, live = peer.isWatching, avatar = peer.avatar)
            LsText(fill(s.discussionWith, "name" to title), style = type.pageTitle.copy(fontSize = type.sectionTitle.fontSize), maxLines = 1)
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, contentPadding = PaddingValues(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val all = messages
            when {
                failed -> item { SocialNote(s.messagesUnavailable) }
                all == null -> item { SocialNote(s.loading) }
                all.isEmpty() -> item { SocialNote(s.noMessagesYet) }
                else -> items(all, key = { it.id }) { MessageBubble(it) }
            }
        }
        Row(Modifier.widthIn(max = 900.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(draft, s.messagePlaceholder, Modifier.weight(1f), focusRequester = memory.requester("conv:field"), onSubmit = send)
            LsButton(s.send, send)
        }
    }
}

/** Bulle d'un message ; une invitation de salon porte « Rejoindre », un titre partagé ouvre sa fiche. */
@Composable
private fun MessageBubble(m: ChatMessage) {
    val s = SocialStrings.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Box(Modifier.fillMaxWidth(), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Column(
            Modifier.widthIn(max = 520.dp).clip(RoundedCornerShape(16.dp)).background(if (m.mine) colors.accent.copy(alpha = 0.2f) else colors.surface)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LsText(messagePreview(m, s), style = type.body15)
            val party = m.partyId
            val title = m.title
            when {
                m.kind == MessageKind.Party && party != null -> LsButton(s.joinRoomShort, { nav.go(Route.Party(party)) }, size = LsButtonSize.Small)
                title != null -> LsButton(title.title, { nav.go(Route.Detail(title.type, title.id)) }, size = LsButtonSize.Small, kind = app.laststream.ui.design.LsButtonKind.Ghost)
            }
            LsText(timeLabel(m.createdAt, offsetAt(m.createdAt), s.isEnglish), style = type.cardMeta, color = colors.dim)
        }
    }
}
