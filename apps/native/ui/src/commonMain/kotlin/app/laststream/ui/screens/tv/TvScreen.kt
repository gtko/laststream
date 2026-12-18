package app.laststream.ui.screens.tv

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvShowMatch
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsTabs
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.rememberFocusMemory

/** Onglets de l'espace TV (hubTabs.ts `tvTabs`) : En direct, Guide TV, Ce soir, Replay. */
internal enum class TvTab { Live, Guide, Tonight, Replay }

/** Ouvre le direct plein écran d'une chaîne ; le zapping parcourt [list]. */
internal fun Navigator.watch(ch: TvChannel, list: List<TvChannel>) {
    if (ch.streams.isNotEmpty()) go(Route.LiveTv(ch, list.filter { it.streams.isNotEmpty() }.ifEmpty { listOf(ch) }))
}

/** Fiche d'une émission (`#/tv/{id}`) : fiche série TMDB. */
internal fun Navigator.openShow(s: TvShow) = go(Route.Detail(MediaType.Series, s.id))

/**
 * Espace TV (barre du haut / rail : « TV », apps/web/src/ui/tvHub.ts) : onglets, puis l'accueil « En direct » (à la une
 * en 16:9, zapping, ce qui passe sur chaque chaîne, ce soir, replay gratuit, émissions du moment), le guide des chaînes
 * gratuites (TNT, Pluto TV, Samsung TV Plus…), la soirée complète et les émissions.
 */
@Composable
fun TvScreen(initialTab: Int = 0) {
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val t = TvStrings.current
    val profileId = (graph.auth.state.value as? AuthState.SignedIn)?.profile?.id
    val hub = remember(graph, profileId) { TvHubState(graph.tv, graph.settings, TvFavorites.storageKey(profileId)) }
    var tab by rememberSaveable { mutableIntStateOf(initialTab) }
    val now by rememberMinuteTick()
    LaunchedEffect(hub) { hub.load() }
    val tabs = listOf(t.live, t.guide, t.tonight, t.replay)
    val header: @Composable () -> Unit = {
        LsTabs(tabs, tab, { tab = it }, Modifier.padding(horizontal = metrics.gutter))
    }
    val top = insets.top + metrics.topbarHeight + 12.dp
    when (TvTab.entries[tab]) {
        TvTab.Guide -> TvGuideTab(hub, now, top, header)
        TvTab.Tonight -> TvTonightTab(hub, now, top, header)
        TvTab.Replay -> TvReplayTab(hub, now, top, header)
        TvTab.Live -> TvLiveTab(hub, now, top, header) { favorites ->
            if (favorites) hub.guideFilter = FAV
            tab = TvTab.Guide.ordinal
        }
    }
}

/** Accueil de l'espace TV (`#/tele`). */
@Composable
private fun TvLiveTab(hub: TvHubState, now: Long, top: androidx.compose.ui.unit.Dp, header: @Composable () -> Unit, onGuide: (favorites: Boolean) -> Unit) {
    val nav = LocalNavigator.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val heroFocus = remember { FocusRequester() }
    val guide = hub.guide
    RestoreFocus(memory, ready = guide != null) { heroFocus }
    LazyColumn(
        Modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = top, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(36.dp),
    ) {
        item(key = "tabs") { header() }
        when {
            hub.failed -> item(key = "error") { TvMessage(TvStrings.current.tvLoadFailed) }
            guide == null -> item(key = "wait") { SkeletonRow() }
            else -> liveSections(guide, hub, now, nav, heroFocus, onGuide)
        }
    }
}

private fun LazyListScope.liveSections(guide: TvGuide, hub: TvHubState, now: Long, nav: Navigator, heroFocus: FocusRequester, onGuide: (favorites: Boolean) -> Unit) {
    val items = TvGuideRules.nowOnChannels(guide, now).filter { it.channel.streams.isNotEmpty() }
    val hero = TvGuideRules.pickHero(items, now)
    val playable = guide.channels.filter { it.streams.isNotEmpty() }
    val watch: (TvChannel) -> Unit = { ch ->
        hub.rememberWatched(ch)
        nav.watch(ch, playable)
    }
    item(key = "hero") {
        if (hero != null) TvHero(hero, now, { watch(hero.channel) }, { onGuide(false) }, heroFocus)
        else TvHead(TvStrings.current.tv, TvStrings.current.noProgramNow)
    }
    if (playable.isNotEmpty()) item(key = "zap") { ZapSection(playable, watch) }
    if (items.isNotEmpty()) item(key = "now") {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            SectionHeader(TvStrings.current.liveNow)
            CardGrid(items) { x ->
                val sub = x.next?.let { fill(TvStrings.current.next, "title" to it.title) } ?: x.current.category
                ProgramCard(x.channel, x.current, sub, now, { watch(x.channel) })
            }
        }
    }
    if (hub.favorites.isNotEmpty()) item(key = "favs") { FavoritesRow(hub, now, hub.shows.orEmpty(), nav) { onGuide(true) } }
    item(key = "tonight") { TonightRow(guide, hub.shows.orEmpty(), now, nav) }
    if (hub.replay.isNotEmpty()) item(key = "replay") { ReplayRow(hub.replay, nav) }
    hub.shows?.takeIf { it.isNotEmpty() }?.let { shows -> item(key = "shows") { ShowsRow(shows, nav) } }
}

/** En-tête sans programme à la une (`.tvh-head`). */
@Composable
internal fun TvHead(title: String, lead: String?) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(title, style = type.pageTitle, maxLines = 1)
        if (lead != null) LsText(lead, style = type.body15, color = colors.muted)
    }
}

/** Zapping (`.tvh-zap`) : une pastille par chaîne, dans l'ordre des numéros. */
@Composable
private fun ZapSection(channels: List<TvChannel>, onPick: (TvChannel) -> Unit) {
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsText(
            TvStrings.current.zap, Modifier.padding(horizontal = metrics.gutter),
            style = LocalLsType.current.rowTitle.copy(fontSize = 15.sp), color = LocalLsColors.current.dim, maxLines = 1,
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = metrics.gutter, vertical = metrics.ringRoom),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(channels, key = { it.id }) { ch -> ZapChip(ch, { onPick(ch) }) }
        }
    }
}

/** « Ce soir à la TV » (ou demain soir après 23 h) : la première partie de soirée, 16 chaînes au plus. */
@Composable
private fun TonightRow(guide: TvGuide, known: List<TvShow>, now: Long, nav: Navigator) {
    val t = TvStrings.current
    val off = utcOffsetMinutes(now * 1000)
    val evening = TvGuideRules.evening(now, off)
    val prime = TvGuideRules.primeTime(guide, evening.date, off).take(16)
    if (prime.isEmpty()) return
    val playable = guide.channels.filter { it.streams.isNotEmpty() }
    ContentRow(prime, title = if (evening.late) t.tomorrowOnTv else t.tonightOnTv, key = { it.channel.id }) { _, a ->
        val show = TvShowMatch.matchKnown(a.program.title, known)
        ProgramCard(
            a.channel, a.program, a.program.category, now,
            onClick = { if (show != null) nav.openShow(show) else nav.watch(a.channel, playable) },
            width = LocalLsMetrics.current.landWidth,
        )
    }
}

@Composable
private fun ReplayRow(list: List<TvShow>, nav: Navigator) {
    val t = TvStrings.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SectionHeader(t.catchUp, hint = t.replayHint)
        ContentRow(list, key = { it.id }) { _, s -> ReplayCard(s, { nav.openShow(s) }) }
    }
}

@Composable
private fun ShowsRow(list: List<TvShow>, nav: Navigator) {
    ContentRow(list.take(16), title = TvStrings.current.currentShows, key = { it.id }) { _, s ->
        PosterCard(s.name, s.posterUrl, { nav.openShow(s) }, subtitle = showSubtitle(s))
    }
}

/** Sous-titre d'une émission : sa prochaine diffusion au guide (« 20:45 · Chaîne »), sinon rien. */
@Composable
internal fun showSubtitle(s: TvShow): String? {
    val a = s.airings.firstOrNull() ?: return null
    val off = utcOffsetMinutes(a.program.start * 1000)
    return app.laststream.core.model.TvTime.hhmm(a.program.start, off) + " · " + a.channel.name
}
