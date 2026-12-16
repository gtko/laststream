package app.laststream.ui.screens.tonight

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.horizontalScroll
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.model.Pick
import app.laststream.core.model.PickSession
import app.laststream.core.model.PickTitle
import app.laststream.core.model.SwipeState
import app.laststream.core.repo.TonightRepository
import app.laststream.ui.design.LandscapeCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.LoadGate
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.SectionTitle
import app.laststream.ui.screens.discover.localMinute
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.rememberLoad
import app.laststream.ui.shell.tryFocus
import kotlinx.coroutines.launch

/** Pile du swipe : la séance du foyer (rejointe ou lancée) à plusieurs, sinon la pile de la sélection. */
suspend fun swipeDeck(repo: TonightRepository, group: Boolean): Pair<List<PickTitle>, PickSession?> {
    val filters = Pick.effective(PickSelection.filters, localMinute())
    if (group) {
        repo.session()?.let { s ->
            val joined = if (s.joined) s else repo.joinSession(s.id).getOrNull() ?: s
            return repo.sessionTitles(joined) to joined
        }
    }
    val deck = repo.deck(filters, localToday())
    val session = if (group) repo.startSession(filters, deck).getOrNull() else null
    return deck to session
}

/**
 * Garder ou passer (web : pickSwipe.ts) : une carte à la fois, ◀ passer, ▶ garder, OK la fiche. Seul : les titres
 * gardés se départagent ensuite en duel. À plusieurs : chaque choix part au serveur, les matchs s'affichent au fil de
 * l'eau, « Terminer la séance » la ferme pour tout le foyer.
 */
@Composable
fun SwipeScreen(group: Boolean) {
    val graph = LocalAppGraph.current
    val text = DiscoveryText.current
    val load = rememberLoad(group, PickSelection.filters) { swipeDeck(graph.tonight, group) }
    PageColumn {
        item(key = "head") {
            PageHead(if (group) text.groupTitle else text.swipeTitle, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), lead = if (group) text.groupHint else text.swipeDesc)
        }
        item(key = "deck") {
            LoadGate(load, text.deckFailed) { (deck, session) -> SwipeBody(deck, session, group) }
        }
    }
}

@Composable
private fun SwipeBody(deck: List<PickTitle>, initial: PickSession?, group: Boolean) {
    val graph = LocalAppGraph.current
    val text = DiscoveryText.current
    val scope = rememberCoroutineScope()
    var state by remember(deck) { mutableStateOf(SwipeState(deck)) }
    var session by remember(initial) { mutableStateOf(initial) }
    var voteError by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    fun choose(keep: Boolean) {
        val t = state.current ?: return
        state = if (keep) state.keep() else state.pass()
        val s = session ?: return
        scope.launch {
            val r = graph.tonight.voteSession(s.id, mapOf(t.key to if (keep) 1 else 0))
            voteError = r.isFailure
            r.getOrNull()?.let { session = it }
        }
    }
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(22.dp)) {
        val current = state.current
        if (current != null) {
            SwipeCard(current, state.at + 1, deck.size, focus, ::choose)
            androidx.compose.runtime.LaunchedEffect(Unit) { focus.tryFocus() }
        } else {
            SwipeDone(state.kept, group) { state = SwipeState(deck.shuffled()) }
        }
        if (voteError) LsText(text.voteFailed, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.danger)
        session?.let { s -> GroupMatches(s, deck) { scope.launch { graph.tonight.endSession(s.id); session = null } } }
    }
}

@Composable
private fun SwipeCard(t: PickTitle, n: Int, total: Int, focus: FocusRequester, choose: (Boolean) -> Unit) {
    val text = DiscoveryText.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val fiche = { nav.go(Route.Detail(t.title.type, t.title.id)) }
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsText(text.progress(n, total), style = type.eyebrow, color = colors.muted, uppercase = true)
        LandscapeCard(
            t.title.title, t.title.backdropUrl ?: t.title.posterUrl, fiche,
            Modifier.widthIn(max = 720.dp).fillMaxWidth().focusRequester(focus).onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (e.key) {
                    Key.DirectionLeft -> { choose(false); true }
                    Key.DirectionRight -> { choose(true); true }
                    else -> false
                }
            },
            logoUrl = t.title.logoUrl, overlay = t.title.year?.toString(), width = 720.dp,
        )
        t.title.overview?.takeIf { it.isNotBlank() }?.let { LsText(it, Modifier.widthIn(max = 640.dp), style = type.body15, color = colors.muted, maxLines = 3) }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            LsButton(text.skip, { choose(false) }, kind = LsButtonKind.Ghost)
            LsButton(text.keep, { choose(true) })
        }
        LsText(text.swipeKeys, style = type.bodySmall, color = colors.dim)
    }
}

@Composable
private fun SwipeDone(kept: List<PickTitle>, group: Boolean, onNewDeck: () -> Unit) {
    val text = DiscoveryText.current
    val nav = LocalNavigator.current
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SectionTitle(if (kept.isEmpty()) text.nothingKept else text.wholeDeck)
        when {
            kept.isEmpty() -> InfoBox(text.changeHint)
            kept.size == 1 -> InfoBox(text.onlyOne)
            !group -> InfoBox(text.settleHint)
        }
        if (kept.isNotEmpty()) TitleStrip(text.kept(kept.size), kept)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (kept.size > 1 && !group) LsButton(text.settle, { PickSelection.kept = kept; nav.go(Route.Pick("duel")) })
            if (kept.size == 1) LsButton(text.openFiche, { nav.go(Route.Detail(kept[0].title.type, kept[0].title.id)) })
            LsButton(text.newDeck, onNewDeck, kind = LsButtonKind.Ghost)
            LsButton(text.changeSelection, { nav.back() }, kind = LsButtonKind.Ghost)
        }
    }
}

/** Matchs de la séance (`.pk-matches`) et participants. */
@Composable
private fun GroupMatches(s: PickSession, deck: List<PickTitle>, onEnd: () -> Unit) {
    val text = DiscoveryText.current
    val matches = s.matches.mapNotNull { k -> deck.firstOrNull { it.key == k } }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(if (matches.isEmpty()) text.yourMatches else text.itsAMatch)
        LsText(text.participants(s.members.size) + " · " + s.members.joinToString(", ") { it.name }, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.muted)
        if (matches.isEmpty()) InfoBox(text.matchesHint) else TitleStrip(text.yourMatches, matches)
        LsButton(text.endSession, onEnd, kind = LsButtonKind.Outline)
    }
}

/** Rangée d'affiches compacte (gardés, matchs). */
@Composable
fun TitleStrip(label: String, titles: List<PickTitle>) {
    val nav = LocalNavigator.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(label, style = LocalLsType.current.eyebrow, color = LocalLsColors.current.muted, uppercase = true)
        Row(Modifier.horizontalScroll(androidx.compose.foundation.rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            titles.forEach { t -> PosterCard(t.title.title, t.title.posterUrl, { nav.go(Route.Detail(t.title.type, t.title.id)) }, width = 130.dp, subtitle = t.title.year?.toString()) }
        }
    }
}

/** Bandeau de la séance à plusieurs en cours dans le foyer (`.pk-live`) : rejoindre ou reprendre. */
@Composable
fun SessionBanner() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val text = DiscoveryText.current
    val load = rememberLoad(Unit) { listOfNotNull(graph.tonight.session()) }
    val s = load.value?.firstOrNull() ?: return
    val by = s.members.firstOrNull { it.id == s.createdBy }?.name
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        InfoBox(text.liveBy(if (s.joined) null else by) + " · " + text.participants(s.members.size))
        LsButton(if (s.joined) text.resumeSession else text.join, { nav.go(Route.Pick("ensemble")) })
    }
}
