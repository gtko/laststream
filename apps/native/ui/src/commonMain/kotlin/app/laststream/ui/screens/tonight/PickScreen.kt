package app.laststream.ui.screens.tonight

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.model.MediaType
import app.laststream.core.model.Pick
import app.laststream.core.model.PickFilters
import app.laststream.core.model.PickTitle
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TonightNote
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.ModeTile
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.SectionTitle
import app.laststream.ui.screens.discover.localMinute
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.rememberLoad
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.rememberFocusMemory

/** Sélection « Ce soir ? » partagée par le hub, le swipe et le duel (le web la garde en session). */
object PickSelection {
    var filters by mutableStateOf(PickFilters())
    /** Titres gardés au swipe, départagés ensuite en duel. */
    var kept by mutableStateOf<List<PickTitle>>(emptyList())
}

/** Tirages affichés en vignettes après le titre proposé (trois suivants, en boucle). */
fun upcoming(deck: List<PickTitle>, at: Int, count: Int = 3): List<Pair<Int, PickTitle>> =
    if (deck.size < 2) emptyList() else (1..minOf(count, deck.size - 1)).map { val i = (at + it) % deck.size; i to deck[i] }

/**
 * « Ce soir ? » (web : pickTonight.ts, variante A) : un titre proposé en grand selon l'humeur, le format et l'heure,
 * « Un autre » pour tirer le suivant ; dessous, les réglages en pastilles puis les autres façons de choisir.
 */
@Composable
fun PickScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val memory = rememberFocusMemory()
    val filters = PickSelection.filters
    val minute = remember(filters) { localMinute() }
    val deck = rememberLoad(filters) { graph.tonight.deck(Pick.effective(filters, minute), localToday()) }
    var at by remember(filters) { mutableIntStateOf(0) }
    val nextFocus = remember { androidx.compose.ui.focus.FocusRequester() }
    RestoreFocus(memory, deck.value != null) { nextFocus }
    PageColumn(fullBleed = true) {
        item(key = "tonight") {
            val list = deck.value
            val current = list?.getOrNull(at)
            when {
                list == null && deck.error == null -> TonightSkeleton()
                current == null -> Column(Modifier.padding(top = 120.dp, start = LocalLsMetrics.current.gutter, end = LocalLsMetrics.current.gutter)) {
                    InfoBox(if (deck.error != null) DiscoveryText.current.deckFailed else DiscoveryText.current.nothingForMood)
                }
                else -> {
                    val detail = rememberLoad(current.key) { graph.tonight.detail(current.title) }
                    TonightCard(
                        current, detail.value ?: app.laststream.core.model.PickDetail(), at + 1, upcoming(list, at), minute,
                        TonightActions(
                            onPlay = { nav.go(Route.Player(PlayRequest(current.title))) },
                            onNext = { at = (at + 1) % list.size },
                            onFiche = { nav.go(Route.Detail(current.title.type, current.title.id)) },
                            onPick = { at = it },
                        ),
                        nextFocus,
                    )
                }
            }
        }
        item(key = "filters") { PickFiltersPanel(filters, minute) { PickSelection.filters = it } }
        item(key = "session") { SessionBanner() }
        item(key = "modes") { PickModes() }
    }
}

/** Réglages en pastilles (`.pk-ctl`) : humeur, format, durée, et la note de l'heure. */
@Composable
fun PickFiltersPanel(filters: PickFilters, minute: Int, onChange: (PickFilters) -> Unit) {
    val text = DiscoveryText.current
    val metrics = LocalLsMetrics.current
    val series = filters.media == MediaType.Series
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        PillLine(text.yourMood) {
            LsChip(text.surprise, filters.mood == null, { onChange(filters.copy(mood = null)) })
            Pick.MOODS.forEach { m -> LsChip(text.moodLabel(m.id), filters.mood == m.id, { onChange(filters.copy(mood = m.id)) }) }
        }
        PillLine(text.format) {
            LsChip(text.films, !series, { onChange(filters.copy(media = MediaType.Movie)) }, icon = LsIcons.Film)
            LsChip(text.seriesLabel, series, { onChange(filters.copy(media = MediaType.Series)) }, icon = LsIcons.Tv)
            LsChip(text.byTime, filters.length == null, { onChange(filters.copy(length = null)) }, icon = LsIcons.Clock)
            Pick.LENGTHS.forEach { l -> LsChip(text.lengthLabel(l.id, series), filters.length == l.id, { onChange(filters.copy(length = l.id)) }) }
        }
        noteText(Pick.note(filters, minute), Pick.clock(minute), text)?.let {
            LsText(it, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.muted)
        }
    }
}

/** Phrase sous les réglages quand la durée suit l'heure (`.pk-note`). */
fun noteText(note: TonightNote, clock: String, text: DiscoveryText): String? = when (note) {
    TonightNote.None -> null
    TonightNote.Under2h -> text.noteUnder2h(clock)
    TonightNote.Under90 -> text.noteUnder90(clock)
    TonightNote.Short -> text.noteShort(clock)
}

@Composable
private fun PillLine(label: String, pills: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(label, style = LocalLsType.current.eyebrow, color = LocalLsColors.current.muted, uppercase = true)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) { pills() }
    }
}

/** Autres façons de choisir (`.pk-modes`) : garder ou passer, à plusieurs, le duel. */
@Composable
private fun PickModes() {
    val text = DiscoveryText.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(text.otherWays)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            val w = if (metrics.isMobile) 240.dp else 300.dp
            ModeTile(LsIcons.Layers, text.swipeTitle, text.swipeDesc, { nav.go(Route.Pick("swipe")) }, width = w)
            ModeTile(LsIcons.Users, text.groupTitle, text.groupDesc, { nav.go(Route.Pick("ensemble")) }, width = w)
            ModeTile(LsIcons.Dice, text.duelTitle, text.duelDesc, { PickSelection.kept = emptyList(); nav.go(Route.Pick("duel")) }, width = w)
        }
    }
}
