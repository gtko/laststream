package app.laststream.ui.screens.insights

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.PersonRole
import app.laststream.core.model.Retro
import app.laststream.core.model.StatsResult
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.LoadGate
import app.laststream.ui.screens.discover.ModeTile
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.SectionTitle
import app.laststream.ui.screens.discover.localOffset
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.rememberLoad
import app.laststream.ui.screens.discover.wallClockMs

/** Libellé du rôle d'une personne dans les statistiques. */
fun roleLabel(role: PersonRole, text: ExploreText): String = text.role(
    when (role) {
        PersonRole.Director -> "Directing"
        PersonRole.Creator -> "Writing"
        PersonRole.Cast -> null
    },
    0,
)

/** Chiffres clés (heures, films, épisodes, séries terminées, record de jours d'affilée). */
fun statTiles(s: StatsResult, text: InsightsText): List<Pair<String, String>> = listOf(
    hoursOf(s.totals.minutes).toString() to text.hoursWatched,
    s.totals.movies.toString() to text.moviesSeen,
    s.totals.episodes.toString() to text.episodesSeen,
    s.totals.seriesDone.toString() to text.seriesDone,
    s.streak.best.toString() to text.dayStreak,
)

/**
 * Statistiques (web : stats.ts, variante A) : chiffres clés, rythme sur 12 mois, genres, décennies, jours, acteurs et
 * réalisateurs, puis les liens vers la rétrospective et la carte du goût.
 */
@Composable
fun StatsScreen() {
    val graph = LocalAppGraph.current
    val text = InsightsText.current
    val load = rememberLoad(Unit) { val now = wallClockMs(); loadStats(graph.discovery, now, localOffset(now)) }
    PageColumn {
        item(key = "head") { PageHead(DiscoveryText.current.stats, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), eyebrow = text.statsLead) }
        item(key = "body") {
            LoadGate(load, text.noHistory) { s ->
                if (s.empty) InfoBox(text.noHistory, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) else StatsBody(s)
            }
        }
        item(key = "links") { InsightLinks() }
    }
}

@Composable
private fun StatsBody(s: StatsResult) {
    val text = InsightsText.current
    val explore = ExploreText.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            statTiles(s, text).forEach { (v, l) -> StatTile(v, l, Modifier.widthIn(min = 180.dp)) }
        }
        if (s.totals.estimatedMinutes > 0) LsText(text.estimated, style = LocalLsType.current.cardMeta, color = LocalLsColors.current.dim)
        Section(text.rhythm) { VBars(s.months.map { text.monthShort(it.month - 1) to it.minutes }) }
        if (s.genres.isNotEmpty()) Section(text.favouriteGenres) { HBars(s.genres.take(6)) }
        if (s.decades.isNotEmpty()) Section(text.decades) { HBars(s.decades.map { "${it.first}" to it.second }) }
        Section(text.weekdays) { VBars(s.weekday.mapIndexed { i, v -> text.weekdaysShort[i] to v }, height = 100) }
        if (s.people.isNotEmpty()) Section(text.people) {
            HBars(s.people.take(8).map { "${it.name} · ${roleLabel(it.role, explore)}" to it.titles }) { explore.titlesCount(it, false) }
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(title)
        content()
    }
}

/** Liens vers la rétrospective (l'année écoulée, ou celle en cours en décembre) et la carte du goût. */
@Composable
private fun InsightLinks() {
    val nav = LocalNavigator.current
    val text = InsightsText.current
    val year = Retro.yearFor(localToday())
    Row(Modifier.padding(horizontal = LocalLsMetrics.current.gutter).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        ModeTile(LsIcons.Party, text.retroReady(year), text.retroOpen, { nav.go(Route.Retro(year)) })
        ModeTile(LsIcons.Compass, DiscoveryText.current.taste, text.tasteOpen, { nav.go(Route.Taste) })
        ModeTile(LsIcons.Calendar, text.calendarTitle, text.calendarLead, { nav.go(Route.Calendar) })
    }
}
