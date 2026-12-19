package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.Conversation
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendRequest
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.MyStatus
import app.laststream.core.model.activeCustomStatus
import app.laststream.core.model.customStatusLabel
import app.laststream.core.model.RailGroup
import app.laststream.core.model.railGroups
import app.laststream.core.repo.SocialRepository
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsTabs
import app.laststream.ui.design.LsText
import app.laststream.core.repo.AuthState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Les amis dont le nom ou le handle contient [query] (insensible à la casse), tous si la recherche est vide. */
fun matchFriends(friends: List<Friend>, query: String): List<Friend> {
    val q = query.trim().lowercase()
    if (q.isEmpty()) return friends
    return friends.filter { q in it.displayName.lowercase() || q in it.handle.full.lowercase() }
}

/**
 * Page « Amis » (socialSidebar.ts, socialStatusEditor.ts, socialConvList.ts) : mon identifiant Nom#TAG et mon statut,
 * recherche ou ajout par Nom#TAG, puis deux onglets : Amis (demandes reçues et envoyées, qui regarde, en ligne, hors
 * ligne, foyer) et Discussions.
 */
@Composable
fun FriendsScreen() {
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val cache = LocalCatalogCache.current
    val memory = rememberFocusMemory()
    val snapshot by graph.social.friends.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var conversations by remember { mutableStateOf<List<Conversation>?>(null) }
    var failed by remember { mutableStateOf(false) }
    val query = rememberTextFieldState()
    LaunchedEffect(Unit) {
        failed = runCatching { graph.social.refresh() }.isFailure
        conversations = runCatching { graph.social.messages.conversations() }.getOrDefault(emptyList())
    }
    RestoreFocus(memory) { memory.requester("friends:field") }
    val s = SocialStrings.current
    val g = metrics.gutter
    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item(key = "title") { PageTitle(s.friends, cache.appeared, gutter = false) }
        item(key = "me") { MeCard(graph.social, memory) }
        item(key = "add") { AddFriend(graph.social, query, memory) }
        item(key = "tabs") {
            val unread = conversations.orEmpty().sumOf { it.unread }
            LsTabs(listOf(s.friends, s.discussions + if (unread > 0) " · $unread" else ""), tab, { tab = it; memory.reset() })
        }
        if (failed) item(key = "down") { SocialNote(s.friendsUnavailable) }
        if (tab == 0) friendsTab(snapshot, matchFriendsSnapshot(snapshot, query.text.toString()), query.text.toString(), memory)
        else conversationsTab(conversations, memory)
    }
}

private fun matchFriendsSnapshot(snapshot: FriendsSnapshot, q: String) =
    snapshot.copy(friends = matchFriends(snapshot.friends, q), household = matchFriends(snapshot.household, q))

/** Mon identifiant et mon statut (socialStatusEditor.ts). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MeCard(social: SocialRepository, memory: FocusMemory) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val me by social.me.collectAsState()
    var editing by remember { mutableStateOf(false) }
    val auth by LocalAppGraph.current.auth.state.collectAsState()
    val mine = me ?: return
    // Mon avatar : celui du serveur, sinon celui du profil de l'appareil (`withLocalAvatar` du web).
    val myAvatar = mine.avatar ?: (auth as? AuthState.SignedIn)?.profile?.avatar
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        FriendAvatar(mine.handle.name, mine.avatarColor, 56.dp, avatar = myAvatar)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(s.myId, style = type.chip, color = colors.dim, uppercase = true)
            LsText(mine.handle.full, style = type.rowTitle)
            val custom = customStatusLabel(activeCustomStatus(mine.custom, nowMs()))
            if (custom.isNotEmpty()) LsText(custom, style = type.bodySmall, color = colors.soft, maxLines = 1)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MyStatus.entries.forEach { st ->
                    LsChip(myStatusLabel(st, s), mine.status == st, { scope.launch { social.setStatus(st) } }, Modifier.focusKey(memory, "status:$st"))
                }
                LsChip(s.customStatusMenu, false, { editing = true }, Modifier.focusKey(memory, "status:custom"))
            }
        }
    }
    StatusEditorDialog(editing, mine.custom, onDismiss = { editing = false })
}

/** Champ « Chercher ou ajouter Nom#TAG » et « Ajouter » ; message de réussite ou d'erreur dessous. */
@Composable
private fun AddFriend(social: SocialRepository, query: TextFieldState, memory: FocusMemory) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val add = {
        val handle = query.text.toString().trim()
        scope.launch {
            social.addFriend(handle)
                .onSuccess { mutual -> message = (if (mutual) fill(s.nowFriend, "f" to handle) else fill(s.requestSentTo, "full" to handle)) to false; query.clearText() }
                .onFailure { message = socialErrorText((it as? ApiException)?.code ?: it.message, s) to true }
        }
        Unit
    }
    Column(Modifier.widthIn(max = 720.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(query, s.addPlaceholder, Modifier.weight(1f), focusRequester = memory.requester("friends:field"), invalid = message?.second == true, onSubmit = add)
            LsButton(s.add, add, Modifier.focusKey(memory, "friends:add"))
        }
        message?.let { (text, error) -> LsText(text, style = type.bodySmall, color = if (error) colors.dangerText else colors.accent) }
    }
}

/** Onglet Amis : demandes, groupes (regarde, en ligne, hors ligne), foyer. */
private fun LazyListScope.friendsTab(all: FriendsSnapshot, shown: FriendsSnapshot, query: String, memory: FocusMemory) {
    if (all.incoming.isNotEmpty() || all.outgoing.isNotEmpty()) {
        item(key = "req-head") { SectionHead(SocialStrings.current.requests) }
        items(all.incoming + all.outgoing, key = { "req:" + it.pid }) { RequestRow(it, memory) }
    }
    if (all.circle.isEmpty()) {
        item(key = "none") { SocialNote(SocialStrings.current.noFriends) }
        return
    }
    if (shown.circle.isEmpty()) {
        item(key = "nomatch") { SocialNote(fill(SocialStrings.current.noFriendMatch, "q" to query)) }
        return
    }
    val groups = railGroups(shown.copy(household = emptyList()))
    RailGroup.entries.forEach { g ->
        val list = groups[g].orEmpty()
        if (list.isEmpty()) return@forEach
        item(key = "g:$g") { SectionHead(groupTitle(g, list.size)) }
        items(list, key = { "f:${g}:" + it.pid }) { FriendRow(it, memory) }
    }
    if (shown.household.isNotEmpty()) {
        item(key = "household") { SectionHead(SocialStrings.current.household) }
        items(shown.household, key = { "h:" + it.pid }) { FriendRow(it, memory) }
    }
}

@Composable
private fun groupTitle(g: RailGroup, n: Int): String {
    val s = SocialStrings.current
    return when (g) {
        RailGroup.Watching -> s.watchingNow
        RailGroup.Online -> fill(s.onlineN, "n" to n)
        RailGroup.Offline -> s.statusOffline
    }
}

/** Ligne d'un ami (`.ss-row`) : avatar et présence, nom, ce qu'il regarde ou son statut ; ouvre sa fiche. */
@Composable
fun FriendRow(f: Friend, memory: FocusMemory) {
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val s = SocialStrings.current
    FocusableCard({ nav.go(Route.FriendProfile(f.pid)) }, Modifier.fillMaxWidth().widthIn(max = 720.dp).focusKey(memory, "friend:${f.pid}"), grow = 1.02f, contentDescription = f.displayName) {
        Row(
            Modifier.fillMaxWidth().cardMedia(14.dp).background(if (active) colors.surface2 else colors.surface).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            FriendAvatar(f.displayName, f.avatarColor, 44.dp, status = f.status, live = f.isWatching, avatar = f.avatar)
            Column(Modifier.weight(1f)) {
                LsText(f.displayName + if (f.favorite) "  ★" else "", style = type.cardTitle.copy(fontSize = 16.sp), maxLines = 1)
                LsText(friendLine(f, s), style = type.cardMeta, color = if (f.isWatching) colors.accent else colors.dim, maxLines = 1)
            }
        }
    }
}

/** Demande reçue (Accepter / Refuser) ou envoyée (« demande envoyée »). */
@Composable
private fun RequestRow(r: FriendRequest, memory: FocusMemory) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    Row(Modifier.widthIn(max = 720.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        FriendAvatar(r.handle.name, r.avatarColor, 44.dp, avatar = r.avatar)
        Column(Modifier.weight(1f)) {
            LsText(r.handle.full, style = type.cardTitle.copy(fontSize = 16.sp), maxLines = 1)
            LsText(if (r.incoming) s.wantsToBeFriend else s.requestSent, style = type.cardMeta, color = colors.dim, maxLines = 1)
        }
        if (r.incoming) {
            LsButton(s.accept, { scope.launch { graph.social.acceptRequest(r.pid) } }, Modifier.focusKey(memory, "req:${r.pid}:ok"), size = LsButtonSize.Small)
            LsButton(s.decline, { scope.launch { graph.social.declineRequest(r.pid) } }, Modifier.focusKey(memory, "req:${r.pid}:no"), kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

/** Onglet Discussions : conversations, la plus récente d'abord, avec les non lus. */
private fun LazyListScope.conversationsTab(list: List<Conversation>?, memory: FocusMemory) {
    if (list == null) {
        item(key = "conv-loading") { SocialNote(SocialStrings.current.loading) }
        return
    }
    if (list.isEmpty()) {
        item(key = "conv-empty") { SocialNote(SocialStrings.current.noDiscussion) }
        return
    }
    items(list.sortedByDescending { it.last?.createdAt ?: 0L }, key = { "conv:" + it.id }) { ConversationRow(it, memory) }
}

@Composable
private fun ConversationRow(c: Conversation, memory: FocusMemory) {
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val s = SocialStrings.current
    val circle by LocalAppGraph.current.social.friends.collectAsState()
    // Le serveur ne donne que la couleur : l'avatar vient de l'ami (`personOf` du web).
    val peerAvatar = c.peerPid?.let { pid -> circle.circle.firstOrNull { it.pid == pid }?.avatar }
    FocusableCard({ nav.go(Route.Conversation(c.id, c.title)) }, Modifier.fillMaxWidth().widthIn(max = 720.dp).focusKey(memory, "conv:${c.id}"), grow = 1.02f, contentDescription = c.title) {
        Row(
            Modifier.fillMaxWidth().cardMedia(14.dp).background(if (active) colors.surface2 else colors.surface).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            FriendAvatar(c.title, c.avatarColor, 44.dp, avatar = peerAvatar)
            Column(Modifier.weight(1f)) {
                LsText(c.title, style = type.cardTitle.copy(fontSize = 16.sp), maxLines = 1)
                LsText(c.last?.let { messagePreview(it, s) } ?: "", style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
            if (c.unread > 0) LsText(fill(s.unreadN, "n" to c.unread), style = type.chip, color = colors.accent)
        }
    }
}
