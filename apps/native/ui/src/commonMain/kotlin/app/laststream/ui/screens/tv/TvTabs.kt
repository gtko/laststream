package app.laststream.ui.screens.tv

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.TvAiring
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvShowMatch
import app.laststream.core.model.TvTime
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.shell.LocalPageInsets

private val DAYS_FR = listOf("jeudi", "vendredi", "samedi", "dimanche", "lundi", "mardi", "mercredi")
private val DAYS_EN = listOf("Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday")
private val MONTHS_FR = listOf("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre")
private val MONTHS_EN = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

/** « samedi 24 octobre » (« Saturday, October 24 ») d'une date AAAA-MM-JJ. */
internal fun dayLabel(date: String, english: Boolean = Strings.current.code == "en"): String {
    val day = TvTime.dayOf(date) ?: return date
    val wd = day.mod(7L).toInt()
    val (_, m, d) = date.split('-').map { it.toInt() }
    return if (english) "${DAYS_EN[wd]}, ${MONTHS_EN[m - 1]} $d" else "${DAYS_FR[wd]} $d ${MONTHS_FR[m - 1]}"
}

/** Soirée complète (`#/tele/soir`) : première partie, puis la suite, chaîne par chaîne. */
@Composable
internal fun TvTonightTab(hub: TvHubState, now: Long, top: Dp, header: @Composable () -> Unit) {
    val nav = LocalNavigator.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    val guide = hub.guide
    val off = utcOffsetMinutes(now * 1000)
    val evening = TvGuideRules.evening(now, off)
    val prime = guide?.let { TvGuideRules.primeTime(it, evening.date, off) }.orEmpty()
    val later = guide?.let { TvGuideRules.secondPart(it, prime, evening.date, off) }.orEmpty()
    val playable = guide?.channels.orEmpty().filter { it.streams.isNotEmpty() }
    val open = { a: TvAiring ->
        val show = TvShowMatch.matchKnown(a.program.title, hub.shows.orEmpty())
        if (show != null) nav.openShow(show) else nav.watch(a.channel, playable)
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = top, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        item(key = "tabs") { header() }
        item(key = "head") { EveningHead(dayLabel(evening.date), if (evening.late) t.tomorrowTitle else t.tonightTitle) }
        when {
            hub.failed -> item(key = "error") { TvMessage(t.tvLoadFailed) }
            guide == null -> item(key = "wait") { SkeletonRow() }
            prime.isEmpty() -> item(key = "none") { TvMessage(t.noEvening) }
            else -> {
                item(key = "p1") { EveningGrid(t.primeTime, prime, now, open) }
                if (later.isNotEmpty()) item(key = "p2") { EveningGrid(t.laterTonight, later, now, open) }
            }
        }
    }
}

@Composable
private fun EveningHead(kicker: String, title: String) {
    val type = LocalLsType.current
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(kicker, style = type.eyebrow.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em), color = LocalLsColors.current.accent, uppercase = true, maxLines = 1)
        LsText(title, style = type.pageTitle, maxLines = 1)
    }
}

@Composable
private fun EveningGrid(title: String, list: List<TvAiring>, now: Long, onOpen: (TvAiring) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsText(title, Modifier.padding(horizontal = LocalLsMetrics.current.gutter), style = LocalLsType.current.rowTitle, maxLines = 1)
        CardGrid(list) { a -> ProgramCard(a.channel, a.program, a.program.category, now, { onOpen(a) }) }
    }
}
