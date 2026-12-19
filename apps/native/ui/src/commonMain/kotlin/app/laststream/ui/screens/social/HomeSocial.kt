package app.laststream.ui.screens.social

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.EveningScope
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendReco
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.friendsOrder
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.home.RowLink
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * « Avec tes amis, maintenant » (homeSocialNow.ts), juste après « Reprendre la lecture » : les amis qui regardent en ce
 * moment (Rejoindre = demande de watch party, Regarder seul = fiche du titre), puis une carte des amis en ligne qui propose
 * une soirée. Seule vue des amis en TV (pas de rail d'avatars). Rien quand personne ne regarde ni n'est en ligne.
 */
@Composable
fun HomeSocialNow(memory: FocusMemory, modifier: Modifier = Modifier) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val snapshot by graph.social.friends.collectAsState()
    LaunchedEffect(Unit) { runCatching { graph.social.refresh() } }
    val m = remember(snapshot) { nowModel(friendsOrder(snapshot)) }
    var planOpen by remember { mutableStateOf(false) }
    val sent = remember { mutableStateMapOf<String, String>() }
    if (m.isEmpty) return
    val cards: List<Any> = m.watching + listOfNotNull(m.online.takeIf { it.isNotEmpty() })
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.withFriendsNow, Modifier.padding(horizontal = metrics.gutter)) {
            LsText(nowCountLine(m, s), style = type.cardMeta.copy(fontSize = 15.sp), color = colors.dim, maxLines = 1)
        }
        ContentRow(cards, key = { (it as? Friend)?.pid ?: "online" }, itemSpacing = 20.dp) { _, c ->
            if (c is Friend) {
                NowWatchCard(
                    c, sent[c.pid], memory,
                    onJoin = {
                        scope.launch {
                            val ok = graph.social.requestJoin(c.pid).isSuccess
                            sent[c.pid] = fill(if (ok) s.joinSent else s.joinRefused, "f" to c.displayName, "name" to c.displayName)
                        }
                    },
                    onAlone = { c.watching?.title?.let { nav.go(Route.Detail(it.type, it.id)) } },
                )
            } else {
                NowOnlineCard(m.online, nobody = m.watching.isEmpty(), onPlan = { planOpen = true }, Modifier.focusKey(memory, "hsn:online"))
            }
        }
    }
    EveningFormDialog(planOpen, friendsOrder(snapshot), onDismiss = { planOpen = false }, onPlanned = { planOpen = false })
}

/**
 * Sections sociales du bas de l'accueil (homeSocialRows.ts) : « Ensemble, ce soir » (soirées à venir et « Rien de
 * prévu ? »), puis « Ce que regardent tes amis » (affiches avec l'ami en pastille, sans les lectures en cours déjà
 * montrées plus haut). Une section sans donnée n'est pas posée ; un échec réseau la fait disparaître sans bruit.
 */
@Composable
fun HomeSocialRows(memory: FocusMemory, modifier: Modifier = Modifier, now: () -> Long = { nowMs() }) {
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    var watching by remember { mutableStateOf<List<FriendWatch>>(emptyList()) }
    var evenings by remember { mutableStateOf<List<Evening>>(emptyList()) }
    var recos by remember { mutableStateOf<List<FriendReco>>(emptyList()) }
    var reload by remember { mutableStateOf(0) }
    LaunchedEffect(reload) {
        evenings = quiet { upcomingEvenings(graph.social.evenings.evenings(EveningScope.Upcoming), now()) }
        watching = quiet { watchingItems(graph.social.homeWatching(), skipLive = true) }
        recos = quiet { graph.social.homeRecommendations().take(RECO_MAX) }
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        if (evenings.isNotEmpty()) TonightSection(evenings, memory, onChanged = { reload++ })
        if (watching.isNotEmpty()) WatchingSection(watching, memory)
        if (recos.isNotEmpty()) RecosSection(recos, memory)
    }
}

/** Lecture silencieuse : la section disparaît si la requête échoue. */
private suspend fun <T> quiet(block: suspend () -> List<T>): List<T> = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Throwable) {
    emptyList()
}

@Composable
private fun TonightSection(evenings: List<Evening>, memory: FocusMemory, onChanged: () -> Unit) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val scope = rememberCoroutineScope()
    val snapshot by graph.social.friends.collectAsState()
    var planOpen by remember { mutableStateOf(false) }
    val cards: List<Evening?> = evenings + listOf(null)
    Column(verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.tonightTogether, Modifier.padding(horizontal = metrics.gutter)) {
            RowLink(s.seeAllEnsemble, { nav.go(Route.Ensemble) }, Modifier.focusKey(memory, "hsr:tonight:all"))
        }
        ContentRow(cards, key = { it?.id ?: "propose" }, itemSpacing = 16.dp) { _, e ->
            if (e == null) {
                ProposeCard(onPlan = { planOpen = true }, Modifier.focusKey(memory, "hsr:propose"))
            } else {
                TonightCard(e, memory, onJoin = {
                    scope.launch { graph.social.evenings.respondEvening(e.id, EveningResponse.Yes).onSuccess { onChanged() } }
                })
            }
        }
    }
    EveningFormDialog(planOpen, friendsOrder(snapshot), onDismiss = { planOpen = false }, onPlanned = { planOpen = false; onChanged() })
}

@Composable
private fun WatchingSection(items: List<FriendWatch>, memory: FocusMemory) {
    val nav = LocalNavigator.current
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.friendsWatchingTitle, Modifier.padding(horizontal = metrics.gutter))
        ContentRow(items, key = { it.friend.pid + ":" + it.title.id }) { _, w ->
            FriendWatchPoster(w, { nav.go(Route.Detail(w.title.type, w.title.id)) }, Modifier.focusKey(memory, "hsr:w:${w.friend.pid}:${w.title.id}"))
        }
    }
}

@Composable
private fun RecosSection(items: List<FriendReco>, memory: FocusMemory) {
    val nav = LocalNavigator.current
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.friendsRecosTitle, Modifier.padding(horizontal = metrics.gutter))
        ContentRow(items, key = { it.friend.pid + ":" + it.title.id }) { _, r ->
            FriendRecoPoster(r, { nav.go(Route.Detail(r.title.type, r.title.id)) }, Modifier.focusKey(memory, "hsr:r:${r.friend.pid}:${r.title.id}"))
        }
    }
}
