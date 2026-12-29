package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ActivityEntry
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendRequest
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.activityItems
import app.laststream.core.model.friendsOrder
import app.laststream.core.repo.SocialRepository
import app.laststream.ui.design.NavColumn
import app.laststream.ui.design.rememberNavColumns
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Sections du mur d'amis (réf. `friendsWall.ts` `wallSections`) : présents d'abord, hors ligne ensuite. */
data class WallSections(val online: List<Friend>, val offline: List<Friend>)

fun splitWallFriends(snapshot: FriendsSnapshot): WallSections {
    val ordered = friendsOrder(snapshot.copy(household = emptyList()))
    val (online, offline) = ordered.partition { it.status != PresenceStatus.Offline }
    return WallSections(online, offline)
}

/** Sous-titre du mur d'amis (`friendsWall.ts` `subtitle`). */
fun wallSubtitle(snapshot: FriendsSnapshot, fs: ForumStrings, s: SocialStrings): String {
    val all = snapshot.friends.size
    if (all == 0) return s.noFriends
    val on = snapshot.friends.count { it.status != PresenceStatus.Offline }
    return if (on > 0) fill(fs.onlineOfTotal, "on" to on, "all" to all) else fill(fs.noneOnline, "all" to all)
}

/** Ligne sous le nom d'une tuile du mur (`friendsWall.ts` `tileLine`). */
fun wallTileLine(friend: Friend, s: SocialStrings, fs: ForumStrings, now: Long): String {
    if (friend.isWatching) return friendLine(friend, s)
    if (friend.status != PresenceStatus.Offline) {
        val custom = listOfNotNull(friend.statusEmoji, friend.statusText).joinToString(" ").trim()
        if (custom.isNotEmpty()) return custom
        return if (friend.status == PresenceStatus.Online) fs.available else presenceLabel(friend.status, s)
    }
    val seen = friend.lastSeen?.let { agoLabel(it, now, s) }.orEmpty()
    return if (seen.isNotEmpty()) "${s.statusOffline} · $seen" else s.statusOffline
}

private data class WallUiData(
    val snapshot: FriendsSnapshot,
    val sections: WallSections,
    val requests: List<FriendRequest>,
    val feed: List<ActivityEntry>,
    val reactions: Map<String, Set<String>>,
    val inviteUrl: String?,
    val meHandle: String?,
    val failed: Boolean,
)

private fun activitySectionIndex(data: WallUiData): Int =
    2 + (if (data.failed) 1 else 0) + (if (data.requests.isNotEmpty()) 1 + data.requests.size else 0) +
        (if (data.sections.online.isNotEmpty()) 2 else 0) + (if (data.sections.offline.isNotEmpty()) 2 else 0)

/** Page Amis en mur de tuiles (réf. `apps/web/src/ui/friendsWall.ts`) : 2 colonnes au bureau, grille 3 colonnes. */
@Composable
fun FriendsWallScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val memory = rememberFocusMemory()
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val snapshot by graph.social.friends.collectAsState()
    val me by graph.social.me.collectAsState()
    var activity by remember { mutableStateOf<List<ActivityEntry>>(emptyList()) }
    var inviteUrl by remember { mutableStateOf<String?>(null) }
    var reactions by remember { mutableStateOf<Map<String, Set<String>>>(emptyMap()) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        failed = runCatching { graph.social.refresh() }.isFailure
        activity = runCatching { graph.social.activity() }.getOrDefault(emptyList())
        val tickets = runCatching { graph.connections.referrals() }.getOrDefault(emptyList())
        inviteUrl = tickets.firstOrNull { (it.state == "free" || it.state == "sent") && it.url.isNotBlank() }?.url
    }
    val data = WallUiData(snapshot, splitWallFriends(snapshot), snapshot.incoming + snapshot.outgoing, activityItems(activity), reactions, inviteUrl, me?.handle?.full, failed)
    val onActivity: () -> Unit = { scope.launch { listState.animateScrollToItem(activitySectionIndex(data)) } }
    val onReact: (String, String) -> Unit = { id, e -> reactions = toggleActivityReaction(reactions, id, e) }
    BoxWithConstraints(Modifier.fillMaxSize().onSocialBack { nav.back() }) {
        val wide = maxWidth >= 900.dp && !LocalLsMetrics.current.isMobile
        if (wide) FriendsWallWide(data, listState, memory, graph.social, onActivity, onReact)
        else FriendsWallNarrow(data, listState, memory, graph.social, onActivity, onReact)
    }
}

@Composable
private fun FriendsWallWide(data: WallUiData, listState: LazyListState, memory: FocusMemory, social: SocialRepository, onActivity: () -> Unit, onReact: (String, String) -> Unit) {
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val topPad = insets.top + metrics.topbarHeight + 20.dp
    val bottomPad = insets.bottom + 96.dp
    // Une zone par colonne : Droite va au volet, Gauche en revient là où on était dans le fil.
    val zones = rememberNavColumns("fil", "volet")
    Row(Modifier.fillMaxSize().padding(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(28.dp)) {
        val feed = Modifier.weight(1f).fillMaxHeight()
        NavColumn(zones, 0) {
            LazyColumn(feed, state = listState, contentPadding = PaddingValues(top = topPad, bottom = bottomPad), verticalArrangement = Arrangement.spacedBy(22.dp)) {
                wallMainItems(data, columns = 3, memory, social, onActivity, onReact)
            }
        }
        NavColumn(zones, 1) { Column(Modifier.width(310.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(top = topPad, bottom = bottomPad), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            InviteFriendCard(data.inviteUrl, data.meHandle)
            if (data.snapshot.household.isNotEmpty()) HouseholdSidebarCard(data.snapshot.household, memory)
        } }
    }
}

@Composable
private fun FriendsWallNarrow(data: WallUiData, listState: LazyListState, memory: FocusMemory, social: SocialRepository, onActivity: () -> Unit, onReact: (String, String) -> Unit) {
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val g = metrics.gutter
    val columns = if (metrics.isMobile) 2 else 3
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) {
        wallMainItems(data, columns, memory, social, onActivity, onReact)
        item(key = "invite") { InviteFriendCard(data.inviteUrl, data.meHandle) }
        if (data.snapshot.household.isNotEmpty()) item(key = "home") { HouseholdSidebarCard(data.snapshot.household, memory) }
    }
}

private fun LazyListScope.wallMainItems(data: WallUiData, columns: Int, memory: FocusMemory, social: SocialRepository, onActivity: () -> Unit, onReact: (String, String) -> Unit) {
    item(key = "head") { WallHeader(data.snapshot, memory, onActivity) }
    item(key = "add") { WallAddForm(social, memory) }
    if (data.failed) item(key = "err") { SocialNote(SocialStrings.current.friendsUnavailable) }
    wallRequests(data.requests, memory)
    wallFriendsGrid(data.sections, columns, memory)
    wallLiveFeed(data.feed, data.reactions, onReact)
}

@Composable
private fun WallHeader(snapshot: FriendsSnapshot, memory: FocusMemory, onActivity: () -> Unit) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    Row(Modifier.fillMaxWidth().semantics { text = AnnotatedString(fs.friendsWall) }, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        SocialBackButton({ nav.back() }, Modifier.focusKey(memory, "wall:back"))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            PageTitle(s.friends, LocalCatalogCache.current.appeared, gutter = false)
            LsText(wallSubtitle(snapshot, fs, s), style = LocalLsType.current.body15, color = LocalLsColors.current.soft, maxLines = 1)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton(s.messages, { nav.go(Route.Friends) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsIcons.Forum)
            LsButton(fs.tabActivity, onActivity, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun WallAddForm(social: SocialRepository, memory: FocusMemory) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val scope = rememberCoroutineScope()
    val query = rememberTextFieldState()
    var feedback by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val submit = {
        val handle = query.text.toString().trim()
        if (handle.isNotEmpty()) {
            scope.launch {
                social.addFriend(handle)
                    .onSuccess { mutual ->
                        feedback = (if (mutual) fill(s.nowFriend, "f" to handle) else fill(s.requestSentTo, "full" to handle)) to false
                        query.clearText()
                    }
                    .onFailure { feedback = socialErrorText((it as? ApiException)?.code ?: it.message, s) to true }
            }
        }
    }
    Column(Modifier.widthIn(max = 560.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialField(query, s.addPlaceholder, Modifier.weight(1f), focusRequester = memory.requester("wall:add"), invalid = feedback?.second == true, onSubmit = submit)
            LsButton(s.add, submit, icon = LsIcons.Plus)
        }
        feedback?.let { (text, isErr) -> LsText(text, style = LocalLsType.current.bodySmall, color = if (isErr) colors.dangerText else colors.accent) }
    }
}

@Composable
private fun WallSectionTitle(title: String, count: Int) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        LsText(title, style = type.rowTitle.copy(fontSize = 20.sp), color = colors.textHi, maxLines = 1)
        LsText(count.toString(), Modifier.clip(RoundedCornerShape(999.dp)).background(colors.surface).padding(horizontal = 9.dp, vertical = 2.dp), style = type.chip.copy(fontSize = 13.sp), color = colors.dim, maxLines = 1)
    }
}

private fun LazyListScope.wallRequests(requests: List<FriendRequest>, memory: FocusMemory) {
    if (requests.isEmpty()) return
    item(key = "req-head") { WallSectionTitle(SocialStrings.current.requests, requests.size) }
    items(requests, key = { "wreq:${it.pid}" }) { req -> WallRequestRow(req, memory) }
}

@Composable
private fun WallRequestRow(r: FriendRequest, memory: FocusMemory) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val shape = RoundedCornerShape(14.dp)
    Row(Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        FriendAvatar(r.handle.name, r.avatarColor, 40.dp, avatar = r.avatar)
        Column(Modifier.weight(1f)) {
            LsText(r.handle.full, style = type.cardTitle, color = colors.textHi, maxLines = 1)
            LsText(if (r.incoming) s.wantsToBeFriend else s.requestSent, style = type.cardMeta, color = colors.muted, maxLines = 1)
        }
        if (r.incoming) {
            LsButton(s.accept, { scope.launch { graph.social.acceptRequest(r.pid) } }, Modifier.focusKey(memory, "wreq:${r.pid}:ok"), size = LsButtonSize.Small)
            LsButton(s.decline, { scope.launch { graph.social.declineRequest(r.pid) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        } else {
            LsButton(s.cancel, { scope.launch { graph.social.declineRequest(r.pid) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

private fun LazyListScope.wallFriendsGrid(sections: WallSections, columns: Int, memory: FocusMemory) {
    if (sections.online.isEmpty() && sections.offline.isEmpty()) {
        item(key = "wall-empty") { SocialNote(SocialStrings.current.noFriends) }
        return
    }
    if (sections.online.isNotEmpty()) {
        item(key = "wall-on-h") { WallSectionTitle(SocialStrings.current.statusOnline, sections.online.size) }
        item(key = "wall-on-g") { WallTileGrid(sections.online, columns, memory) }
    }
    if (sections.offline.isNotEmpty()) {
        item(key = "wall-off-h") { WallSectionTitle(SocialStrings.current.statusOffline, sections.offline.size) }
        item(key = "wall-off-g") { WallTileGrid(sections.offline, columns, memory) }
    }
}

@Composable
private fun WallTileGrid(friends: List<Friend>, columns: Int, memory: FocusMemory) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        friends.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                row.forEach { friend -> WallFriendTile(friend, memory, Modifier.weight(1f)) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun WallFriendTile(friend: Friend, memory: FocusMemory, modifier: Modifier = Modifier) {
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    val live = friend.isWatching
    val line = wallTileLine(friend, SocialStrings.current, fs, nowMs())
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        FocusableCard({ nav.go(Route.FriendProfile(friend.pid)) }, Modifier.fillMaxWidth().focusKey(memory, "wtile:${friend.pid}"), contentDescription = "${friend.displayName} · $line") {
            WallFriendCardMedia(friend, line, live, Modifier.fillMaxWidth().aspectRatio(16f / 10f).cardMedia(16.dp))
        }
        val w = friend.watching
        if (live && w != null) {
            LsButton(fill(fs.joinFriend, "name" to friend.displayName), { nav.go(Route.Detail(w.title.type, w.title.id)) }, kind = LsButtonKind.Primary, size = LsButtonSize.Small, icon = LsIcons.Play)
        }
    }
}

@Composable
private fun WallFriendCardMedia(friend: Friend, line: String, live: Boolean, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val offline = friend.status == PresenceStatus.Offline
    val art = friend.watching?.title?.backdropUrl ?: friend.watching?.title?.posterUrl
    val shape = RoundedCornerShape(16.dp)
    val border = if (live) Modifier.border(2.dp, colors.accent, shape) else Modifier.border(1.dp, colors.line, shape)
    Box(modifier.clip(shape).background(Brush.linearGradient(listOf(colors.surface2, colors.surface))).then(border).graphicsLayer { alpha = if (offline) 0.84f else 1f }) {
        if (art != null) LsImage(art, null, Modifier.matchParentSize())
        if (offline) Box(Modifier.matchParentSize().background(colors.bg.copy(alpha = 0.35f)))
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to colors.bg.copy(alpha = 0.1f), 0.55f to colors.bg.copy(alpha = 0.38f), 1f to colors.bg.copy(alpha = 0.96f))))
        if (live) {
            LsText(ForumStrings.current.liveBadge, Modifier.align(Alignment.TopStart).padding(12.dp).clip(RoundedCornerShape(999.dp)).background(colors.accent).padding(horizontal = 10.dp, vertical = 4.dp), style = type.chip.copy(fontSize = 11.sp), color = colors.onAccent, uppercase = true)
        }
        Row(Modifier.align(Alignment.BottomStart).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FriendAvatar(friend.displayName, friend.avatarColor, 44.dp, status = if (live) null else friend.status, live = live, avatar = friend.avatar)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText(friend.displayName, style = type.cardTitle.copy(fontSize = 16.sp, fontWeight = FontWeight.ExtraBold), color = colors.textHi, maxLines = 1)
                LsText(line, style = type.cardMeta.copy(fontSize = 13.sp), color = colors.soft, maxLines = 1)
            }
        }
    }
}

private fun LazyListScope.wallLiveFeed(feed: List<ActivityEntry>, reactions: Map<String, Set<String>>, onReact: (String, String) -> Unit) {
    if (feed.isEmpty()) return
    item(key = "wfeed-h") { SectionHead(ForumStrings.current.liveFeed) }
    items(feed, key = { "wfeed:${it.id}" }) { entry ->
        val nav = LocalNavigator.current
        LiveActivityCard(
            entry = entry,
            selectedReactions = reactions[entry.id].orEmpty(),
            onReact = { emoji -> onReact(entry.id, emoji) },
            onAction = { nav.go(Route.Detail(entry.title.type, entry.title.id)) },
            onFriend = { nav.go(Route.FriendProfile(entry.pid)) },
        )
    }
}
