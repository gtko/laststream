package app.laststream.ui.screens.insights

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.CivilDate
import app.laststream.core.model.Pick
import app.laststream.core.model.Retro
import app.laststream.core.model.RetroResult
import app.laststream.core.model.RetroTitle
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.discover.InfoBox
import app.laststream.ui.screens.discover.LoadGate
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.PageHead
import app.laststream.ui.screens.discover.localOffset
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.longDate
import app.laststream.ui.screens.discover.rememberLoad

/** Pages de la rétrospective, dans l'ordre (celles sans matière sont sautées). */
enum class RetroPage { Time, Movies, Series, Month, Binge, Day, Late, Persona, Summary }

/** Pages montrées pour un résultat. */
fun retroPages(r: RetroResult): List<RetroPage> = RetroPage.entries.filter { p ->
    when (p) {
        RetroPage.Movies -> r.topMovies.isNotEmpty()
        RetroPage.Series -> r.topSeries.isNotEmpty()
        RetroPage.Month -> r.month == null && Retro.best(r.months) >= 0
        RetroPage.Binge -> r.binge != null
        RetroPage.Day -> r.recordDay != null
        RetroPage.Late -> r.lateNight != null
        else -> true
    }
}

/** Date longue d'un jour « AAAA-MM-JJ » (le texte brut s'il est illisible). */
fun dayLabel(day: String, text: InsightsText): String = CivilDate.parse(day)?.let { longDate(it, text) } ?: day

/**
 * Rétrospective « Wrapped » (web : retro.ts, variante A) : l'année (ou le mois) racontée en pages — temps passé, films,
 * séries, mois le plus chargé, marathon, record, séance tardive, profil — puis la synthèse. ◀ ▶ ou Précédent / Suivant.
 */
@Composable
fun RetroScreen(year: Int = 0, month: Int = 0) {
    val graph = LocalAppGraph.current
    val text = InsightsText.current
    val y = if (year > 0) year else Retro.yearFor(localToday())
    val m = month.takeIf { it in 1..12 }
    val load = rememberLoad(y, m) { loadRetro(graph.discovery, y, m, localOffset()) }
    PageColumn {
        item(key = "head") { PageHead(text.retroTitle(y, m), Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
        item(key = "story") {
            LoadGate(load, text.retroEmpty) { r ->
                if (r.empty) InfoBox(text.retroEmpty, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) else RetroStory(r)
            }
        }
    }
}

@Composable
private fun RetroStory(r: RetroResult) {
    val text = InsightsText.current
    val colors = LocalLsColors.current
    val pages = remember(r) { retroPages(r) }
    var at by remember(r) { mutableIntStateOf(0) }
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        val shape = RoundedCornerShape(20.dp)
        Column(
            Modifier.fillMaxWidth().heightIn(min = 360.dp).clip(shape)
                .background(Brush.linearGradient(listOf(colors.accent.copy(alpha = 0.35f), colors.surface, colors.bg))).padding(36.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            AnimatedContent(pages[at], transitionSpec = { fadeIn(LsMotion.tween(320)) togetherWith fadeOut(LsMotion.tween(200)) }, label = "retro") { p ->
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { RetroPageBody(p, r) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(text.previous, { at = (at - 1).coerceAtLeast(0) }, kind = LsButtonKind.Ghost, enabled = at > 0)
            LsButton(if (at < pages.size - 1) text.next else text.summary, { at = (at + 1).coerceAtMost(pages.size - 1) })
            LsText("${at + 1} / ${pages.size}", Modifier.padding(top = 12.dp), style = LocalLsType.current.cardMeta, color = colors.muted)
        }
    }
}

@Composable
private fun RetroPageBody(p: RetroPage, r: RetroResult) {
    val text = InsightsText.current
    when (p) {
        RetroPage.Time -> Big(text.hours(hoursOf(r.minutes)), text.retroTime)
        RetroPage.Movies -> TitlesPage(text.topMovies, r.topMovies)
        RetroPage.Series -> TitlesPage(text.topSeries, r.topSeries)
        RetroPage.Month -> Big(text.monthLong(Retro.best(r.months)), text.bestMonth)
        RetroPage.Binge -> r.binge?.let { b -> Big(text.binge(b.episodes, b.name.orEmpty()), dayLabel(b.day, text)) }
        RetroPage.Day -> r.recordDay?.let { d -> Big(dayLabel(d.day, text), text.recordDay + " · " + text.hours(hoursOf(d.minutes))) }
        RetroPage.Late -> r.lateNight?.let { (min, name) -> Big(Pick.clock(min), text.lateNight(Pick.clock(min)) + (name?.let { " · $it" } ?: "")) }
        RetroPage.Persona -> text.persona(r.persona.name, r.personaGenre).let { (name, line) -> Big(name, line, text.yourPersona) }
        RetroPage.Summary -> RetroSummary(r)
    }
}

@Composable
private fun Big(value: String, caption: String, eyebrow: String? = null) {
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    if (eyebrow != null) LsText(eyebrow, style = type.eyebrow, color = colors.accent, uppercase = true)
    LsText(value, style = type.heroTitle.copy(fontSize = if (LocalLsMetrics.current.isMobile) 34.sp else 56.sp), maxLines = 3)
    LsText(caption, style = type.heroDesc, color = colors.soft)
}

@Composable
private fun TitlesPage(title: String, titles: List<RetroTitle>) {
    LsText(title, style = LocalLsType.current.sectionTitle)
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        titles.take(5).forEach { t -> PosterCard(t.name.orEmpty(), t.posterUrl, {}, width = 150.dp, subtitle = "${hoursOf(t.minutes)} h") }
    }
}

@Composable
private fun RetroSummary(r: RetroResult) {
    val text = InsightsText.current
    LsText(text.summary, style = LocalLsType.current.sectionTitle)
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        StatTile(hoursOf(r.minutes).toString(), text.hoursWatched)
        StatTile(r.movies.toString(), text.moviesSeen)
        StatTile(r.episodes.toString(), text.episodesSeen)
    }
    if (r.genres.isNotEmpty()) HBars(r.genres.take(5))
}
