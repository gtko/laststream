package app.laststream.ui.screens.social

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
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
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.ActivityEntry
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.EveningScope
import app.laststream.core.model.EveningTab
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.activityItems
import app.laststream.core.model.eveningsFor
import app.laststream.core.model.friendsOrder
import app.laststream.core.model.roomIdOfCode
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsTabs
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.social.party.CreatePartyDialog
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Données de la page Ensemble, chargées à l'arrivée (une requête par source, aucun sondage). */
@Stable
class EnsembleData {
    var rooms by mutableStateOf<List<PartyRoom>>(emptyList())
    var upcoming by mutableStateOf<List<Evening>>(emptyList())
    var past by mutableStateOf<List<Evening>>(emptyList())
    var activity by mutableStateOf<List<ActivityEntry>>(emptyList())
    var loading by mutableStateOf(true)
    var eveningsFailed by mutableStateOf(false)

    suspend fun load(graph: AppGraph) {
        loading = true
        runCatching { graph.social.refresh() }
        rooms = runCatching { graph.party.publicRooms() }.getOrDefault(emptyList())
        loadEvenings(graph)
        activity = runCatching { graph.social.activity() }.getOrDefault(emptyList())
        loading = false
    }

    suspend fun loadEvenings(graph: AppGraph) {
        val r = runCatching {
            val ev = graph.social.evenings
            (ev.evenings(EveningScope.Upcoming) + ev.evenings(EveningScope.Invites)).distinctBy { it.id } to ev.evenings(EveningScope.Past)
        }
        eveningsFailed = r.isFailure
        r.getOrNull()?.let { (u, p) -> upcoming = u.sortedBy { it.startsAt }; past = p.sortedByDescending { it.startsAt } }
    }
}

/**
 * Page « Ensemble » (ensemble.ts, maquette « Rangées façon accueil ») : titre, sous-titre et actions (Créer un salon,
 * Planifier une soirée, Rejoindre avec un code, Tous les amis), onglets Maintenant / Ce soir / À venir / Salons publics /
 * Passées. « Maintenant » : rangées « Tes amis », « Salons et soirées », « Activité de tes amis ».
 */
@Composable
fun EnsembleScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val scope = rememberCoroutineScope()
    val data = remember { EnsembleData() }
    val snapshot by graph.social.friends.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var codeOpen by rememberSaveable { mutableStateOf(false) }
    var createOpen by remember { mutableStateOf(false) }
    var planOpen by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { data.load(graph) }
    RestoreFocus(memory) { memory.requester("ens:create") }
    val respond: (Evening, EveningResponse) -> Unit = { e, r ->
        scope.launch { graph.social.evenings.respondEvening(e.id, r); data.loadEvenings(graph) }
    }
    LazyColumn(
        Modifier.fillMaxSize().onSocialBack { if (codeOpen) { codeOpen = false; true } else nav.back() },
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(32.dp),
    ) {
        item(key = "hero") {
            EnsembleHero(memory, nav, codeOpen, { codeOpen = !codeOpen }, onCreate = { createOpen = true }, onPlan = { planOpen = true })
        }
        item(key = "tabs") {
            val s = SocialStrings.current
            LsTabs(EnsembleTab.entries.map { ensembleTabLabel(it, s) }, tab, { tab = it; memory.reset() }, Modifier.padding(horizontal = metrics.gutter))
        }
        val actions = EveningActions(respond, onOpen = { e -> scope.launch { graph.social.evenings.openEvening(e.id).onSuccess { nav.go(Route.Party(it)) } } },
            onJoin = { id -> nav.go(Route.Party(id)) }, onCancel = { e -> scope.launch { graph.social.evenings.cancelEvening(e.id); data.loadEvenings(graph) } })
        when (EnsembleTab.entries[tab]) {
            EnsembleTab.Now -> nowTab(data, snapshot, memory, nav, actions, onCreate = { createOpen = true }, onPlan = { planOpen = true })
            EnsembleTab.Public -> publicTab(data.rooms, memory, onJoin = { nav.go(Route.Party(it.id)) }, onRefresh = { scope.launch { data.load(graph) } })
            else -> eveningsTab(EnsembleTab.entries[tab], data, memory, actions, onRetry = { scope.launch { data.loadEvenings(graph) } })
        }
    }
    CreatePartyDialog(createOpen, onDismiss = { createOpen = false }, onCreated = { createOpen = false; nav.go(Route.Party(it)) })
    EveningFormDialog(planOpen, friendsOrder(snapshot), onDismiss = { planOpen = false }, onPlanned = { planOpen = false; scope.launch { data.loadEvenings(graph) } })
}

/** En-tête : titre, sous-titre, actions et formulaire « Rejoindre avec un code » (ensemble.ts `heroHTML`). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EnsembleHero(memory: FocusMemory, nav: Navigator, codeOpen: Boolean, onToggleCode: () -> Unit, onCreate: () -> Unit, onPlan: () -> Unit) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val cache = LocalCatalogCache.current
    val titleSize = if (metrics.isMobile) 34.sp else 52.sp
    val subSize = if (metrics.isTv) 20.sp else 18.sp
    val gap = if (metrics.isTv) 24.dp else 12.dp
    Column(Modifier.padding(horizontal = metrics.gutter).riseIn("ens:hero", cache.appeared), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialBackButton({ nav.back() }, Modifier.focusKey(memory, "ens:back"))
            LsText(s.ensemble, Modifier.weight(1f), style = type.pageTitle.copy(fontSize = titleSize), maxLines = 1)
            LsButton(ForumStrings.current.friendsWall, { nav.go(Route.FriendsWall) }, Modifier.focusKey(memory, "ens:wall"), kind = LsButtonKind.Ghost, size = app.laststream.ui.design.LsButtonSize.Small)
            LsButton(ForumStrings.current.forum, { nav.go(Route.Forum()) }, Modifier.focusKey(memory, "ens:forum"), kind = LsButtonKind.Ghost, size = app.laststream.ui.design.LsButtonSize.Small)
        }
        LsText(s.ensembleSub, Modifier.widthIn(max = 620.dp), style = type.body15.copy(fontSize = subSize), color = colors.soft)
        FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(gap), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(s.createRoom, onCreate, Modifier.focusKey(memory, "ens:create"), icon = LsIcons.Plus)
            LsButton(s.planEvening, onPlan, Modifier.focusKey(memory, "ens:plan"), kind = LsButtonKind.Ghost, icon = LsIcons.Calendar)
            LsButton(s.joinWithCode, onToggleCode, Modifier.focusKey(memory, "ens:code"), kind = LsButtonKind.Ghost, icon = LsIcons.Link)
            LsButton(s.allFriends, { nav.go(Route.Friends) }, Modifier.focusKey(memory, "ens:friends"), kind = LsButtonKind.Ghost, icon = LsIcons.Forum)
        }
        if (codeOpen) CodeForm(nav)
    }
}

/** « Rejoindre avec un code » : lien d'invitation, `#/party/<id>` ou identifiant du salon. */
@Composable
private fun CodeForm(nav: Navigator) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    var codeError by remember { mutableStateOf(false) }
    val code = rememberTextFieldState()
    val join = {
        val id = roomIdOfCode(code.text.toString())
        codeError = id == null
        if (id != null) nav.go(Route.Party(id))
    }
    Row(Modifier.widthIn(max = 620.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        SocialField(code, s.codePlaceholder, Modifier.weight(1f), invalid = codeError, onSubmit = join)
        LsButton(s.join, join)
    }
    if (codeError) LsText(s.codeNotRecognized, style = type.bodySmall, color = colors.dangerText)
}

/** Onglet « Maintenant » : les trois rangées. */
private fun LazyListScope.nowTab(
    data: EnsembleData,
    snapshot: app.laststream.core.model.FriendsSnapshot,
    memory: FocusMemory,
    nav: Navigator,
    actions: EveningActions,
    onCreate: () -> Unit,
    onPlan: () -> Unit,
) {
    item(key = "friends") {
        FriendsRow(
            friendsOrder(snapshot).take(app.laststream.core.model.FRIENDS_ROW_MAX), memory,
            onFriend = { nav.go(Route.FriendProfile(it.pid)) }, onAdd = { nav.go(Route.Friends) }, onAll = { nav.go(Route.Friends) },
        )
    }
    item(key = "sessions") {
        val items = sessionItems(snapshot, data.rooms, data.upcoming)
        SessionsRow(items, data.loading, memory, onItem = { openSession(it, nav, actions) }, onCreate = onCreate, onPlan = onPlan)
    }
    item(key = "activity") {
        ActivityRow(activityItems(data.activity), memory, onOpen = { nav.go(Route.Detail(it.title.type, it.title.id)) })
    }
    item(key = "live-strip") {
        SocialLiveStrip(
            snapshot = snapshot,
            onFriend = { nav.go(Route.FriendProfile(it.pid)) },
            onAddFriend = { nav.go(Route.Friends) },
            onOpenWall = { nav.go(Route.FriendsWall) },
        )
    }
}

/** Action d'une carte de « Salons et soirées ». */
private fun openSession(item: SessionItem, nav: Navigator, actions: EveningActions) {
    when (item) {
        is SessionItem.Room -> nav.go(Route.Party(item.room.id))
        is SessionItem.Watch -> nav.go(Route.FriendProfile(item.friend.pid))
        is SessionItem.Night -> {
            val e = item.evening
            when {
                e.partyId != null -> actions.onJoin(e.partyId!!)
                canOpenRoom(e, nowMs()) -> actions.onOpen(e)
                canAnswer(e, nowMs()) && e.myResponse != EveningResponse.Yes -> actions.onRespond(e, EveningResponse.Yes)
            }
        }
    }
}

/** Onglet « Salons publics » : salons listés, ou encadré vide, et « Actualiser la liste ». */
private fun LazyListScope.publicTab(rooms: List<PartyRoom>, memory: FocusMemory, onJoin: (PartyRoom) -> Unit, onRefresh: () -> Unit) {
    item(key = "pub-head") {
        val s = SocialStrings.current
        SectionHead(s.tabPublic, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) {
            LsButton(s.refreshList, onRefresh, Modifier.focusKey(memory, "pub:refresh"), kind = LsButtonKind.Ghost, size = app.laststream.ui.design.LsButtonSize.Small)
        }
    }
    if (rooms.isEmpty()) {
        item(key = "pub-empty") { SocialNote(SocialStrings.current.noOpenRoom, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
    } else {
        items(rooms, key = { "pub:" + it.id }) { r ->
            Box(Modifier.fillMaxWidth().padding(horizontal = LocalLsMetrics.current.gutter)) {
                SessionCard(SessionItem.Room(r, null, public = true), { onJoin(r) }, Modifier.focusKey(memory, "pub:${r.id}"))
            }
        }
    }
}

/** Onglets des soirées (Ce soir, À venir, Passées) : cartes de soirée ou encadré vide. */
private fun LazyListScope.eveningsTab(tab: EnsembleTab, data: EnsembleData, memory: FocusMemory, actions: EveningActions, onRetry: () -> Unit) {
    val now = nowMs()
    val (start, end) = localDayBounds(now, offsetAt(now))
    val which = when (tab) {
        EnsembleTab.Tonight -> EveningTab.Tonight
        EnsembleTab.Past -> EveningTab.Past
        else -> EveningTab.Upcoming
    }
    val list = eveningsFor(which, if (which == EveningTab.Past) (data.past + data.upcoming).distinctBy { it.id } else data.upcoming, now, start, end)
    if (data.eveningsFailed) {
        item(key = "ev-err") { EveningsError(onRetry, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
        return
    }
    if (list.isEmpty()) {
        item(key = "ev-empty") { EveningsEmpty(which, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
        return
    }
    items(list, key = { "ev:" + it.id }) { e ->
        EveningCard(e, now, actions, memory, Modifier.padding(horizontal = LocalLsMetrics.current.gutter))
    }
}
