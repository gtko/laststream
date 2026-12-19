package app.laststream.ui.screens.home

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CivilDate
import app.laststream.core.model.CollectionCategory
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.EditorialRow
import app.laststream.core.model.HomeRow
import app.laststream.core.model.RowStyle
import app.laststream.core.model.SceneDef
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.Week
import app.laststream.core.model.WeekRelease
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.discover.AllCollectionsTile
import app.laststream.ui.screens.discover.CollectionTile
import app.laststream.ui.screens.discover.ServiceTile
import app.laststream.ui.screens.discover.collectionTileWidth
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.scenes.SceneTile
import app.laststream.ui.screens.scenes.dailyScenes
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey
import kotlinx.coroutines.CancellationException

/** Blocs éditoriaux de l'accueil (web : homeEditorial.ts) : sélection de la semaine, scènes du jour, frise, services. */
@Stable
class HomeDiscovery internal constructor(val kid: Boolean, val today: CivilDate) {
    var editorial by mutableStateOf<List<EditorialRow>>(emptyList())
        internal set
    var week by mutableStateOf<List<WeekRelease>>(emptyList())
        internal set
    var services by mutableStateOf<List<StreamingService>>(emptyList())
        internal set
    var scenes by mutableStateOf<List<SceneDef>>(emptyList())
        internal set
}

private suspend fun <T> quiet(block: suspend () -> T, fallback: T): T = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Throwable) {
    fallback
}

/** Charge les blocs éditoriaux (chacun pour soi : un bloc en échec disparaît sans gêner les autres). */
@Composable
fun rememberHomeDiscovery(kid: Boolean): HomeDiscovery {
    val graph = LocalAppGraph.current
    val h = remember(kid) { HomeDiscovery(kid, localToday()) }
    androidx.compose.runtime.LaunchedEffect(h) {
        if (!kid) {
            h.scenes = quiet({ dailyScenes(graph) }, emptyList())
            h.editorial = quiet({ graph.discovery.editorial() }, emptyList())
        }
        h.week = quiet({ graph.discovery.weekReleases(h.today) }, emptyList())
        h.services = quiet({ graph.discovery.services() }, emptyList())
    }
    return h
}

/** Rangée « À regarder plus tard » : les derniers ajouts à Ma liste (`laterRow.ts`). */
fun laterRow(list: List<TitleSummary>, title: String): HomeRow? =
    list.takeIf { it.isNotEmpty() }?.let { HomeRow("later", title, it.take(LATER_MAX), RowStyle.Posters) }

private const val LATER_MAX = 20

/** Scènes du jour (bloc « scenes » du web, juste après « Reprendre la lecture »). */
fun LazyListScope.scenesItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>) {
    if (h.scenes.isNotEmpty()) item(key = "scenes-today") { ScenesTodayRow(h.scenes, memory, appeared) }
}

/** Sélection de la semaine (titres de l'IA, sur-titre et phrase d'accroche) puis frise de la semaine (blocs « ed » et « wk »). */
fun LazyListScope.editorialItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>, open: (TitleSummary) -> Unit) {
    h.editorial.forEach { row ->
        item(key = "ed:${row.id}") { EditorialBlock(row, memory, appeared, open) }
    }
    if (h.week.isNotEmpty()) item(key = "week") { WeekStrip(Week.byDay(Week.mondayOf(h.today), h.week), h.today, appeared) }
}

/**
 * Bloc « svc » (renderHomeCollections de collections.ts) : « Services de streaming » (tuiles du catalogue, GIF au survol,
 * « Toutes les collections » au bout, liens « Tout voir » et « Nouveautés par service »). Profil enfant : l'ancienne
 * rangée des services TMDB (renderServices).
 */
fun LazyListScope.servicesItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>) {
    if (h.kid) {
        if (h.services.isNotEmpty()) item(key = "services") { ServicesRow(h.services, memory, appeared) }
        return
    }
    val svcs = Collections.serviceFolders(Collections.catalog)
    if (svcs.isNotEmpty()) item(key = "services") { ServiceFoldersRow(svcs, memory, appeared) }
}

/** Bloc « col » : trois rangées de collections du jour (aucune pour un profil enfant). */
fun LazyListScope.collectionItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>) {
    if (h.kid) return
    Collections.rotatingRows(Collections.catalog, h.today).forEach { c ->
        item(key = "col:${c.id}") { CollectionRow(c, memory, appeared) }
    }
}

@Composable
private fun EditorialBlock(row: EditorialRow, memory: FocusMemory, appeared: MutableSet<String>, open: (TitleSummary) -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.riseIn("home:ed:${row.id}", appeared), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) {
            LsText(InsightsText.current.editorialKicker, style = type.eyebrow, color = colors.accent, uppercase = true)
            row.pitch?.let { LsText(it, Modifier.widthIn(max = 760.dp), style = type.bodySmall, color = colors.muted, maxLines = 2) }
        }
        TitleRow(HomeRow("ed:${row.id}", row.title, row.items), memory, open)
    }
}

@Composable
private fun ScenesTodayRow(scenes: List<SceneDef>, memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    ContentRow(scenes, Modifier.riseIn("home:scenes", appeared), title = InsightsText.current.scenesToday, key = { it.id }) { _, s ->
        SceneTile(s, { nav.go(Route.Scenes(s.id)) }, Modifier.focusKey(memory, "home:scene:${s.id}"))
    }
}

/** Frise « Sorties de la semaine » (`.wk-strip`) : un jour par colonne, affiches des sorties du jour. */
@Composable
private fun WeekStrip(days: List<Pair<CivilDate, List<WeekRelease>>>, today: CivilDate, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    val text = InsightsText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val g = LocalLsMetrics.current.gutter
    Column(Modifier.riseIn("home:week", appeared), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(text.weekReleases, Modifier.padding(horizontal = g), style = type.rowTitle)
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = g), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
            days.forEach { (day, list) ->
                Column(Modifier.width(150.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    LsText("${text.weekdaysShort[day.weekday]} ${day.day}", style = type.eyebrow, color = if (day == today) colors.accent else colors.muted, uppercase = true)
                    list.take(2).forEach { r ->
                        PosterCard(r.title.title, r.title.posterUrl, { nav.go(Route.Detail(r.title.type, r.title.id)) }, width = 150.dp, subtitle = text.lane(r.lane.name))
                    }
                }
            }
        }
    }
}

@Composable
private fun ServicesRow(services: List<StreamingService>, memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    ContentRow(services, Modifier.riseIn("home:services", appeared), title = DiscoveryText.current.services, key = { it.slug }, grow = 1.05f) { _, s ->
        ServiceTile(s, { nav.go(Route.Service(s.slug)) }, Modifier.focusKey(memory, "home:svc:${s.slug}"))
    }
}

/** Lien de rangée (`.row-link`) : 13 sp gras, accent, souligné au survol, focalisable. */
@Composable
internal fun RowLink(label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val i = rememberLsInteraction()
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    val on = i.state.active
    LsText(
        label,
        modifier.ring(LsRings.control(), 6.dp) { if (i.state.ringVisible) 1f else 0f }.lsClickable(i, onClick, label = label).padding(horizontal = 4.dp, vertical = 6.dp),
        style = type.bodySmall.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold, textDecoration = if (on) TextDecoration.Underline else null),
        color = colors.accent, maxLines = 1,
    )
}

@Composable
private fun ServiceFoldersRow(folders: List<CollectionFolder>, memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    val text = ExploreText.current
    val w = collectionTileWidth()
    val entries: List<CollectionFolder?> = folders + null
    ContentRow(
        entries, Modifier.riseIn("home:services", appeared), title = DiscoveryText.current.services, key = { it?.id ?: "all" }, grow = 1.04f,
        titleTrailing = {
            RowLink(Strings.current.seeAll, { nav.go(Route.Collections(Collections.SERVICES_CATEGORY)) })
            RowLink(text.servicesLead, { nav.go(Route.Services) })
        },
    ) { _, f ->
        if (f == null) AllCollectionsTile(text.allCollections, { nav.go(Route.Collections()) }, Modifier.width(w).focusKey(memory, "home:svc:all"))
        else CollectionTile(f, { nav.go(Route.Folder(f.id)) }, Modifier.width(w).focusKey(memory, "home:svc:${f.id}"), brand = true)
    }
}

@Composable
private fun CollectionRow(c: CollectionCategory, memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    val w = collectionTileWidth()
    ContentRow(
        c.folders, Modifier.riseIn("home:col:${c.id}", appeared), title = c.title, key = { it.id }, grow = 1.04f,
        titleTrailing = { RowLink(Strings.current.seeAll, { nav.go(Route.Collections(c.id)) }) },
    ) { _, f ->
        CollectionTile(f, { nav.go(Route.Folder(f.id)) }, Modifier.width(w).focusKey(memory, "home:col:${f.id}"))
    }
}
