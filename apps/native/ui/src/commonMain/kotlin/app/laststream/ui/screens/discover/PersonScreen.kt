package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.CivilDate
import app.laststream.core.model.HomeRow
import app.laststream.core.model.PersonPage
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.formatScore
import app.laststream.ui.shell.rememberFocusMemory

/** Âge révolu à la date [at]. */
fun ageAt(birth: CivilDate, at: CivilDate): Int =
    at.year - birth.year - if (at.month < birth.month || (at.month == birth.month && at.day < birth.day)) 1 else 0

/** Date longue (« 12 mars 1970 », « March 12, 1970 »). */
fun longDate(d: CivilDate, text: InsightsText): String {
    val month = text.monthLong(d.month - 1)
    return if (text.en) "$month ${d.day}, ${d.year}" else "${d.day} ${month.lowercase()} ${d.year}"
}

/** Ligne de naissance (et de décès) d'une personnalité, null sans date de naissance. */
fun lifeLine(p: PersonPage, today: CivilDate, explore: ExploreText, insights: InsightsText): String? {
    val birth = CivilDate.parse(p.birthday) ?: return null
    val death = CivilDate.parse(p.deathday)
    return if (death != null) {
        explore.bornDied(longDate(birth, insights), longDate(death, insights), ageAt(birth, death))
    } else {
        explore.born(longDate(birth, insights), ageAt(birth, today), p.gender == 1)
    }
}

/** Rangées de la filmographie (populaires, récents, mieux notés, réalisation). */
fun personRows(p: PersonPage, text: ExploreText): List<HomeRow> = listOf(
    HomeRow("popular", text.mostPopular, p.popular),
    HomeRow("recent", text.mostRecent, p.recent),
    HomeRow("best", text.bestRated, p.best),
    HomeRow("directed", text.directing, p.directed),
).filter { it.items.isNotEmpty() }

/**
 * Fiche personnalité (web : person.ts, variante A) : portrait, métier, naissance, lieu, biographie (« Lire la suite »),
 * repères (titres, années d'activité, note moyenne), bouton Suivre, puis rangées de sa filmographie.
 */
@Composable
fun PersonScreen(id: String) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    val load = rememberLoad(id) { graph.discovery.person(id) }
    val toast = rememberToastState()
    Box(Modifier.fillMaxSize()) {
        PageColumn {
            item(key = "person") {
                LoadGate(load, text.personFailed) { p -> PersonHead(p) { toast.show(it) } }
            }
            load.value?.let { p ->
                personRows(p, text).forEach { row ->
                    item(key = "row:${row.id}") { TitleRow(row, memory, { nav.go(Route.Detail(it.type, it.id)) }) }
                }
            }
        }
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

@Composable
private fun PersonHead(p: PersonPage, onFailed: (String) -> Unit) {
    val text = ExploreText.current
    val insights = InsightsText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    Row(Modifier.padding(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
        LsImage(p.photoUrl, p.name, Modifier.width(if (metrics.isMobile) 120.dp else 220.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(14.dp)))
        Column(Modifier.widthIn(max = 760.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LsText(text.role(p.department, p.gender), style = type.eyebrow, color = colors.accent, uppercase = true)
            LsText(p.name, style = type.pageTitle, maxLines = 2)
            val life = listOfNotNull(lifeLine(p, localToday(), text, insights), p.birthPlace).joinToString(" · ")
            if (life.isNotEmpty()) LsText(life, style = type.meta, color = colors.soft)
            PersonFacts(p)
            PersonFollowButton(p.id, p.name, LocalAppGraph.current.follows, onFailed)
            p.biography?.takeIf { it.isNotBlank() }?.let { Biography(p.id, it) }
        }
    }
}

@Composable
private fun Biography(id: String, bio: String) {
    var expanded by remember(id) { mutableStateOf(false) }
    LsText(bio, style = LocalLsType.current.body15, color = LocalLsColors.current.muted, maxLines = if (expanded) Int.MAX_VALUE else 4)
    if (!expanded && bio.length > 280) LsButton(ExploreText.current.readMore, { expanded = true }, kind = LsButtonKind.Ghost)
}

@Composable
private fun PersonFacts(p: PersonPage) {
    val text = ExploreText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val facts = buildList {
        if (p.movies + p.series > 0) add(text.titlesCount(p.movies + p.series, false))
        if (p.firstYear != null && p.lastYear != null) add("${p.firstYear}–${p.lastYear} · ${text.yearsActive}")
        p.averageRating?.let { add(formatScore(it) + "/10 · " + text.avgRating) }
    }
    if (facts.isNotEmpty()) LsText(facts.joinToString("   ·   "), style = type.bodySmall, color = colors.muted)
}
