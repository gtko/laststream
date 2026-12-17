package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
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
import androidx.compose.ui.graphics.Brush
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
import app.laststream.ui.design.CardFallbackTitle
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

/**
 * Mur d'amis en direct (réf. `apps/web/src/ui/friendsWall.ts`) : en-tête avec compteurs, ajout Nom#TAG, demandes,
 * grille de tuiles d'amis (en direct / en ligne / hors ligne) avec bouton « Rejoindre » ou « Voir la fiche », profils
 * du foyer (« Sur ce compte ») et fil d'activité en direct avec réactions rapides.
 */
@Composable
fun FriendsWallScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val snapshot by graph.social.friends.collectAsState()
    var activity by remember { mutableStateOf<List<ActivityEntry>>(emptyList()) }
    var reactions by remember { mutableStateOf<Map<String, Set<String>>>(emptyMap()) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        failed = runCatching { graph.social.refresh() }.isFailure
        activity = runCatching { graph.social.activity() }.getOrDefault(emptyList())
    }
    val g = metrics.gutter
    val sections = splitWallFriends(snapshot)
    val feed = activityItems(activity)
    LazyColumn(
        Modifier.fillMaxSize().onSocialBack { nav.back() },
        state = rememberLazyListState(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        item(key = "head") { WallHeader(snapshot, memory) }
        item(key = "add") { WallAddForm(graph.social, memory) }
        if (failed) item(key = "err") { SocialNote(SocialStrings.current.friendsUnavailable) }
        wallRequests(snapshot.incoming + snapshot.outgoing, memory)
        wallFriendsGrid(sections, memory)
        if (snapshot.household.isNotEmpty()) item(key = "home") { HouseholdSection(snapshot.household, memory) }
        wallLiveFeed(feed, reactions, onReact = { id, emoji -> reactions = toggleActivityReaction(reactions, id, emoji) })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WallHeader(snapshot: FriendsSnapshot, memory: FocusMemory) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialBackButton({ nav.back() }, Modifier.focusKey(memory, "wall:back"))
            PageTitle(fs.friendsWall, cache.appeared, gutter = false)
        }
        LsText(wallSubtitle(snapshot, fs, s), style = type.body15, color = colors.soft)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(s.messages, { nav.go(Route.Friends) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsIcons.Forum)
            LsButton(fs.forum, { nav.go(Route.Forum()) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsIcons.Users)
        }
    }
}

@Composable
private fun WallAddForm(social: SocialRepository, memory: FocusMemory) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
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
    Column(Modifier.widthIn(max = 680.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(query, s.addPlaceholder, Modifier.weight(1f), focusRequester = memory.requester("wall:add"), invalid = feedback?.second == true, onSubmit = submit)
            LsButton(s.add, submit, icon = LsIcons.Plus)
        }
        feedback?.let { (text, isErr) -> LsText(text, style = type.bodySmall, color = if (isErr) colors.dangerText else colors.accent) }
    }
}

private fun LazyListScope.wallRequests(requests: List<FriendRequest>, memory: FocusMemory) {
    if (requests.isEmpty()) return
    item(key = "req-head") { SectionHead("${SocialStrings.current.requests} · ${requests.size}") }
    items(requests, key = { "wreq:${it.pid}" }) { req -> WallRequestRow(req, memory) }
}

@Composable
private fun WallRequestRow(r: FriendRequest, memory: FocusMemory) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    Row(Modifier.widthIn(max = 720.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        FriendAvatar(r.handle.name, r.avatarColor, 42.dp, avatar = r.avatar)
        Column(Modifier.weight(1f)) {
            LsText(r.handle.full, style = type.cardTitle, maxLines = 1)
            LsText(if (r.incoming) s.wantsToBeFriend else s.requestSent, style = type.cardMeta, color = colors.dim, maxLines = 1)
        }
        if (r.incoming) {
            LsButton(s.accept, { scope.launch { graph.social.acceptRequest(r.pid) } }, Modifier.focusKey(memory, "wreq:${r.pid}:ok"), size = LsButtonSize.Small)
            LsButton(s.decline, { scope.launch { graph.social.declineRequest(r.pid) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        } else {
            LsButton(s.cancel, { scope.launch { graph.social.declineRequest(r.pid) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
private fun LazyListScope.wallFriendsGrid(sections: WallSections, memory: FocusMemory) {
    if (sections.online.isEmpty() && sections.offline.isEmpty()) {
        item(key = "wall-empty") { SocialNote(SocialStrings.current.noFriends) }
        return
    }
    if (sections.online.isNotEmpty()) {
        item(key = "wall-on-h") { SectionHead("${SocialStrings.current.statusOnline} · ${sections.online.size}") }
        item(key = "wall-on-g") { WallTileFlow(sections.online, memory) }
    }
    if (sections.offline.isNotEmpty()) {
        item(key = "wall-off-h") { SectionHead("${SocialStrings.current.statusOffline} · ${sections.offline.size}") }
        item(key = "wall-off-g") { WallTileFlow(sections.offline, memory) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WallTileFlow(friends: List<Friend>, memory: FocusMemory) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        friends.forEach { friend -> WallFriendTile(friend, memory) }
    }
}

@Composable
private fun WallFriendTile(friend: Friend, memory: FocusMemory) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val live = friend.isWatching
    val line = wallTileLine(friend, s, fs, nowMs())
    val art = friend.watching?.title?.backdropUrl ?: friend.watching?.title?.posterUrl
    Column(Modifier.width(248.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FocusableCard({ nav.go(Route.FriendProfile(friend.pid)) }, Modifier.fillMaxWidth().focusKey(memory, "wtile:${friend.pid}"), contentDescription = "${friend.displayName} · $line") {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 10f).cardMedia(14.dp).background(colors.surface2)) {
                LsImage(art, null, Modifier.matchParentSize(), fallback = { CardFallbackTitle(friend.displayName) })
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.25f to colors.bg.copy(alpha = 0.1f), 1f to colors.bg.copy(alpha = 0.92f))))
                if (live) {
                    LsText(
                        fs.liveBadge, Modifier.align(Alignment.TopStart).padding(10.dp).clip(RoundedCornerShape(999.dp)).background(colors.accent).padding(horizontal = 10.dp, vertical = 4.dp),
                        style = type.chip.copy(fontSize = 11.sp), color = colors.onAccent, uppercase = true,
                    )
                }
                Row(Modifier.align(Alignment.BottomStart).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    FriendAvatar(friend.displayName, friend.avatarColor, 36.dp, status = friend.status, live = live, avatar = friend.avatar)
                    Column(Modifier.weight(1f)) {
                        LsText(friend.displayName, style = type.cardTitle, color = colors.onMedia, maxLines = 1)
                        LsText(line, style = type.cardMeta, color = colors.onMedia.copy(alpha = 0.85f), maxLines = 1)
                    }
                }
            }
        }
        val actionText = if (live) fill(fs.joinFriend, "name" to friend.displayName) else fs.viewDetail
        val onAction = {
            val w = friend.watching
            if (live && w != null) nav.go(Route.Detail(w.title.type, w.title.id)) else nav.go(Route.FriendProfile(friend.pid))
        }
        LsButton(actionText, onAction, Modifier.fillMaxWidth(), kind = if (live) LsButtonKind.Primary else LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HouseholdSection(household: List<Friend>, memory: FocusMemory) {
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SectionHead(fs.onThisAccount)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            household.forEach { p ->
                LsButton(p.displayName, { nav.go(Route.FriendProfile(p.pid)) }, Modifier.focusKey(memory, "whome:${p.pid}"), kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}

private fun LazyListScope.wallLiveFeed(
    feed: List<ActivityEntry>,
    reactions: Map<String, Set<String>>,
    onReact: (String, String) -> Unit,
) {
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
