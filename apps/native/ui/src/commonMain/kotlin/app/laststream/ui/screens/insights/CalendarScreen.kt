package app.laststream.ui.screens.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.CalEvent
import app.laststream.core.model.CalKind
import app.laststream.core.model.Calendar
import app.laststream.core.model.CivilDate
import app.laststream.core.model.GridDay
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LandscapeCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.LoadGate
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.SectionTitle
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.longDate
import app.laststream.ui.screens.discover.rememberLoad

/** Ligne d'une sortie : épisode (« S2 É5 · titre »), sortie de film (cinéma, streaming…), ou personne suivie. */
fun eventLine(e: CalEvent, text: InsightsText): String = when (e.kind) {
    CalKind.Episode -> listOfNotNull(e.label.takeIf { it.isNotEmpty() }, e.episodeTitle).joinToString(" · ")
    CalKind.Movie -> e.release?.let { text.release(it.name) } ?: text.kind(e.kind.name)
    CalKind.Person -> text.with(e.label)
}

/**
 * Calendrier des sorties (web : calendarPage.ts, variante A) : grille du mois, jours marqués, filtres Séries / Films /
 * Personnes, et la liste du jour choisi. Mois précédent / suivant.
 */
@Composable
fun CalendarScreen() {
    val graph = LocalAppGraph.current
    val text = InsightsText.current
    val today = remember { localToday() }
    var ym by remember { mutableStateOf(today.year to today.month) }
    var kinds by remember { mutableStateOf(CalKind.entries.toSet()) }
    val (year, month) = ym
    val load = rememberLoad(ym) {
        val first = CivilDate(year, month, 1)
        Calendar.mergeEpisodes(graph.discovery.calendar(first.plusDays(-first.weekday), first.plusDays(42)))
    }
    PageColumn {
        item(key = "head") {
            PageHead(text.calendarTitle, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), lead = text.calendarLead) {
                CalendarToolbar(year, month, kinds, { ym = Calendar.shiftMonth(year, month, it) }, { kinds = it })
            }
        }
        item(key = "grid") {
            LoadGate(load, text.calendarEmpty) { all -> CalendarBody(year, month, all.filter { it.kind in kinds }, today) }
        }
    }
}

@Composable
private fun CalendarToolbar(year: Int, month: Int, kinds: Set<CalKind>, onShift: (Int) -> Unit, onKinds: (Set<CalKind>) -> Unit) {
    val text = InsightsText.current
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        LsButton(null, { onShift(-1) }, kind = LsButtonKind.Ghost, icon = LsIcons.Back, contentDescription = text.previous)
        LsText(text.monthLong(month - 1) + " " + year, style = LocalLsType.current.rowTitle)
        LsButton(text.next, { onShift(1) }, kind = LsButtonKind.Ghost)
        CalKind.entries.forEach { k ->
            LsChip(text.kinds(k.name), k in kinds, { onKinds(if (k in kinds && kinds.size > 1) kinds - k else kinds + k) })
        }
    }
}

@Composable
private fun CalendarBody(year: Int, month: Int, events: List<CalEvent>, today: CivilDate) {
    val text = InsightsText.current
    val byDate = remember(events) { Calendar.groupByDate(events) }
    var sel by remember(year, month, events) { mutableStateOf(Calendar.selectedDate(year, month, events, today)) }
    val metrics = LocalLsMetrics.current
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        if (events.isEmpty()) InfoBox(text.calendarEmpty)
        Column(Modifier.widthIn(max = 900.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                text.weekdaysShort.forEach { LsText(it, Modifier.weight(1f), style = LocalLsType.current.cardMeta, color = LocalLsColors.current.muted, uppercase = true) }
            }
            Calendar.monthGrid(year, month).forEach { week ->
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    week.forEach { d -> DayCell(d, byDate[d.date.iso].orEmpty().size, d.date == sel, d.date == today, Modifier.weight(1f)) { sel = d.date } }
                }
            }
        }
        SectionTitle(if (sel == today) text.today else longDate(sel, text))
        DayEvents(byDate[sel.iso].orEmpty())
    }
}

@Composable
private fun DayCell(d: GridDay, count: Int, selected: Boolean, isToday: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(10.dp)
    FocusableCard(onClick, modifier, grow = 1.04f, contentDescription = d.date.iso) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(1.4f).cardMedia(10.dp)
                .background(if (selected) colors.accent.copy(alpha = 0.25f) else colors.surface, shape)
                .border(1.dp, if (isToday) colors.accent else colors.line, shape).padding(8.dp),
        ) {
            LsText(d.date.day.toString(), style = LocalLsType.current.bodySmall, color = if (d.inMonth) colors.text else colors.dim)
            if (count > 0) LsText("• $count", Modifier.align(Alignment.BottomEnd), style = LocalLsType.current.cardMeta, color = colors.accent)
        }
    }
}

@Composable
private fun DayEvents(list: List<CalEvent>) {
    val text = InsightsText.current
    val nav = LocalNavigator.current
    if (list.isEmpty()) {
        LsText(text.nothingThisDay, style = LocalLsType.current.body15, color = LocalLsColors.current.muted)
        return
    }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        list.take(6).forEach { e ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LandscapeCard(e.title.title, e.title.backdropUrl ?: e.title.posterUrl, { nav.go(Route.Detail(e.title.type, e.title.id)) }, width = 260.dp)
                LsText(eventLine(e, text), style = LocalLsType.current.cardMeta, color = LocalLsColors.current.muted, maxLines = 1)
            }
        }
    }
}
