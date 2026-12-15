package app.laststream.ui.screens.tonight

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.Duel
import app.laststream.core.model.DuelResult
import app.laststream.core.model.DuelSide
import app.laststream.core.model.DuelState
import app.laststream.core.model.Pick
import app.laststream.core.model.PickTitle
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.Taste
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
import app.laststream.ui.screens.discover.localMinute
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.rememberLoad
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/** Noms des genres qui ont guidé le choix (« Animation, Comédie »). */
fun guidedGenres(r: DuelResult, text: ExploreText): String = Taste.genreKeys(r.genres).joinToString(", ") { text.genreLabel(it) }

/**
 * Le duel (web : pickDuel.ts) : deux titres côte à côte, on choisit, le gagnant affronte le challenger le plus proche de
 * ses goûts ; en 5 tours, le titre du soir, puis trois autres « dans la même veine ». Part des titres gardés au swipe
 * s'il y en a, sinon de la pile de la sélection.
 */
@Composable
fun DuelScreen() {
    val graph = LocalAppGraph.current
    val text = DiscoveryText.current
    val kept = PickSelection.kept
    val load = rememberLoad(kept, PickSelection.filters) {
        listOfNotNull(Duel.start(kept.takeIf { it.size >= 2 } ?: graph.tonight.deck(Pick.effective(PickSelection.filters, localMinute()), localToday())))
    }
    PageColumn {
        item(key = "head") { PageHead(text.duelTitle, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), lead = text.duelDesc) }
        item(key = "duel") {
            LoadGate(load, text.deckFailed) { list ->
                val start = list.firstOrNull()
                if (start == null) InfoBox(text.notEnoughDuel, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) else DuelBody(start)
            }
        }
    }
}

@Composable
private fun DuelBody(start: DuelState) {
    var state by remember(start) { mutableStateOf(start) }
    var result by remember(start) { mutableStateOf<DuelResult?>(null) }
    val r = result
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) {
        if (r != null) {
            DuelEnd(r) { state = start; result = null }
        } else {
            DuelRound(state) { side -> Duel.choose(state, side)?.let { state = it } ?: run { result = Duel.result(state, side) } }
        }
    }
}

@Composable
private fun DuelRound(s: DuelState, choose: (DuelSide) -> Unit) {
    val text = DiscoveryText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val memory = rememberFocusMemory()
    RestoreFocus(memory) { memory.requester("duel:left") }
    Column(Modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        LsText(text.round(s.round, s.rounds), style = type.eyebrow, color = colors.accent, uppercase = true)
        LsText(text.whichOne, style = type.sectionTitle)
        Row(horizontalArrangement = Arrangement.spacedBy(28.dp), verticalAlignment = Alignment.CenterVertically) {
            DuelSideCard(s.left, Modifier.focusKey(memory, "duel:left")) { choose(DuelSide.Left) }
            LsText("VS", style = type.rowTitle, color = colors.muted)
            DuelSideCard(s.right, Modifier.focusKey(memory, "duel:right")) { choose(DuelSide.Right) }
        }
        LsText(text.duelKeys, style = type.bodySmall, color = colors.dim)
    }
}

@Composable
private fun DuelSideCard(t: PickTitle, modifier: Modifier, onClick: () -> Unit) {
    val w = if (LocalLsMetrics.current.isMobile) 140.dp else 240.dp
    PosterCard(t.title.title, t.title.posterUrl, onClick, modifier, subtitle = t.title.year?.toString(), width = w)
}

@Composable
private fun DuelEnd(r: DuelResult, onReplay: () -> Unit) {
    val text = DiscoveryText.current
    val nav = LocalNavigator.current
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    val w = r.winner
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        LsText(text.yourPick, style = type.eyebrow, color = colors.accent, uppercase = true)
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            PosterCard(w.title.title, w.title.posterUrl, { nav.go(Route.Detail(w.title.type, w.title.id)) }, width = 200.dp)
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                LsText(w.title.title, style = type.heroTitle, maxLines = 2)
                guidedGenres(r, ExploreText.current).takeIf { it.isNotEmpty() }?.let { LsText(text.guided(it), style = type.body15, color = colors.muted) }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    LsButton(text.playNow, { nav.go(Route.Player(PlayRequest(w.title))) })
                    LsButton(text.openFiche, { nav.go(Route.Detail(w.title.type, w.title.id)) }, kind = LsButtonKind.Ghost)
                    LsButton(text.replay, onReplay, kind = LsButtonKind.Ghost)
                }
            }
        }
        if (r.also.isNotEmpty()) TitleStrip(text.sameVein, r.also)
    }
}
