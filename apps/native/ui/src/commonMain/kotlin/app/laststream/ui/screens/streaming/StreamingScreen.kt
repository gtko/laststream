package app.laststream.ui.screens.streaming

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.i18n.TvTexts
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamingRules
import app.laststream.core.repo.StreamingRepository
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsTabs
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.shell.LocalPageInsets
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** Onglets de l'espace Streaming (hubTabs.ts `streamingTabs`). */
internal enum class StreamingTab { ForYou, Live, Videos, Channels, Later }

/** Onglets affichés : « En direct » est masqué quand Twitch n'est pas actif et qu'aucun live n'est en cours. */
internal fun visibleStreamingTabs(feed: StreamFeed?): List<StreamingTab> =
    if (feed != null && !feed.twitch && feed.lives.isEmpty()) {
        listOf(StreamingTab.ForYou, StreamingTab.Videos, StreamingTab.Channels, StreamingTab.Later)
    } else {
        StreamingTab.entries
    }

private fun tabLabel(tab: StreamingTab, t: TvTexts): String = when (tab) {
    StreamingTab.ForYou -> t.forYou
    StreamingTab.Live -> t.live
    StreamingTab.Videos -> t.videos
    StreamingTab.Channels -> t.myChannels
    StreamingTab.Later -> t.watchLater
}

/**
 * Actions communes des onglets : ouvrir une vidéo ou un live dans le lecteur officiel (navigateur ou application YouTube /
 * Twitch de l'appareil), cocher « Vu », mettre de côté, suivre une chaîne.
 */
@Stable
internal class StreamingActions(
    private val repo: StreamingRepository,
    private val scope: CoroutineScope,
    private val open: (String) -> Unit,
    val goTab: (StreamingTab) -> Unit,
) {
    fun openVideo(id: String) = runCatching { open(StreamingRules.youtubeUrl(id)) }
    fun openLive(login: String) = runCatching { open(StreamingRules.twitchUrl(login)) }
    fun openUrl(url: String) = runCatching { open(url) }
    fun toggleSeen(id: String, seen: Boolean) { scope.launch { runCatching { repo.markSeen(id, !seen) } } }
    fun toggleLater(v: FeedVideo) { scope.launch { repo.toggleLater(LaterVideo(v.id, v.title, v.channel)) } }
    fun removeLater(v: LaterVideo) { scope.launch { repo.toggleLater(v) } }
    fun follow(ch: FollowedChannel) { scope.launch { repo.follow(ch) } }
    fun unfollow(ch: FollowedChannel) { scope.launch { runCatching { repo.unfollow(ch.p, ch.id) } } }
}

/**
 * Espace « Streaming » (barre du haut / rail, flag « youtube-twitch ») : les chaînes YouTube et Twitch suivies, présentées
 * comme une télé. Onglets : Pour toi, En direct (si Twitch actif), Vidéos (défilement infini), Mes chaînes, À regarder plus tard.
 */
@Composable
fun StreamingScreen(initialTab: Int = 0) {
    val graph = LocalAppGraph.current
    val repo = graph.streaming
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val state = remember(repo) { StreamingState(repo) }
    val initial = StreamingTab.entries[initialTab.coerceIn(0, StreamingTab.entries.lastIndex)]
    var selectedName by rememberSaveable { mutableStateOf(initial.name) }
    var pick by rememberPick()
    val channels by repo.channels.collectAsState()
    val visibleTabs = visibleStreamingTabs(state.feed)
    val current = visibleTabs.firstOrNull { it.name == selectedName } ?: StreamingTab.ForYou
    val selectedIndex = visibleTabs.indexOf(current).coerceAtLeast(0)
    val actions = remember(repo) { StreamingActions(repo, scope, { uri.openUri(it) }, { selectedName = it.name }) }
    LaunchedEffect(state, channels) {
        coroutineScope {
            launch { state.load() }
            launch { state.loadAvatars(channels) }
        }
    }
    LaunchedEffect(state, current) {
        if (current == StreamingTab.Videos && state.videos.isEmpty()) state.loadMore()
    }
    val labels = visibleTabs.map { tabLabel(it, t) }
    val listContent: LazyListScope.() -> Unit = remember(
        labels,
        visibleTabs,
        selectedIndex,
        current,
        channels,
        pick,
        state.feed,
        state.upcoming,
        state.popular,
        state.videos,
        state.more,
        state.avatars,
    ) {
        {
            item(key = "tabs") {
                LsTabs(labels, selectedIndex, { i -> selectedName = visibleTabs[i].name }, Modifier.padding(horizontal = metrics.gutter))
            }
            tabContent(current, state, channels, pick, { pick = if (pick == it) "" else it }, actions)
        }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = insets.top + metrics.topbarHeight + 12.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
        content = listContent,
    )
}

private fun LazyListScope.tabContent(
    tab: StreamingTab,
    state: StreamingState,
    channels: List<FollowedChannel>,
    pick: String,
    onPick: (String) -> Unit,
    actions: StreamingActions,
) {
    when {
        tab == StreamingTab.Later -> laterTab(actions)
        tab == StreamingTab.Channels -> item(key = "channels") { MyChannels(channels, state, actions) }
        channels.isEmpty() -> noChannels(tab, state, actions)
        else -> when (tab) {
            StreamingTab.Live -> liveTab(state, channels, actions)
            StreamingTab.Videos -> videosTab(state, actions)
            else -> forYouTab(state, channels, pick, onPick, actions)
        }
    }
}

/** Aucune chaîne suivie : invitation à en ajouter (et lives populaires sur l'onglet En direct). */
private fun LazyListScope.noChannels(tab: StreamingTab, state: StreamingState, actions: StreamingActions) {
    val t = TvStrings.current
    if (tab == StreamingTab.Live) {
        item(key = "head") { StreamingHead(t.live, null) }
        item(key = "void") { VoidPanel(t.followTwitch, t.followTwitchText, t.findStreamer, compact = true) { actions.goTab(StreamingTab.Channels) } }
        item(key = "popular") { PopularLives(state, emptyList(), actions) }
    } else {
        item(key = "head") { StreamingHead(if (tab == StreamingTab.Videos) t.videos else t.streaming, null) }
        item(key = "void") { VoidPanel(t.followCreators, t.followCreatorsText, t.addChannels) { actions.goTab(StreamingTab.Channels) } }
    }
}

/** Colonne de titre d'un onglet (`.st-head`). */
@Composable
internal fun StreamingHead(title: String, lead: String?) {
    app.laststream.ui.screens.tv.TvHead(title, lead)
}

/** Remplacement de la liste « Vu » d'une carte : l'état courant lu dans le dépôt. */
@Composable
internal fun rememberMarks(): Pair<Set<String>, Set<String>> {
    val repo = LocalAppGraph.current.streaming
    val seen by repo.seen.collectAsState()
    val later by repo.later.collectAsState()
    return seen to later.map { it.id }.toSet()
}

/** Onglet « À regarder plus tard ». */
private fun LazyListScope.laterTab(actions: StreamingActions) {
    item(key = "later") { LaterContent(actions) }
}

/** Valeur mémorisée de la chaîne choisie dans « Tes chaînes » (Pour toi). */
@Composable
internal fun rememberPick() = rememberSaveable { mutableStateOf("") }
