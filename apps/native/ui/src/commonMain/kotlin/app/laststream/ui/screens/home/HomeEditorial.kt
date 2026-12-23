package app.laststream.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.CivilDate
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
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.discover.NamedTile
import app.laststream.ui.screens.discover.ServiceCard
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

/** Services de streaming (PR #430), sélection de la semaine, scènes du jour, frise de la semaine. */
fun LazyListScope.editorialItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>, open: (TitleSummary) -> Unit) {
    if (h.services.isNotEmpty()) item(key = "services") { ServicesRow(h.services, memory, appeared) }
    h.editorial.forEachIndexed { index, row ->
        item(key = "ed:${row.id}") { EditorialBlock(row, first = index == 0, memory, appeared, open) }
    }
    if (h.scenes.isNotEmpty()) item(key = "scenes-today") { ScenesTodayRow(h.scenes, memory, appeared) }
    if (h.week.isNotEmpty()) item(key = "week") { WeekStrip(Week.byDay(Week.mondayOf(h.today), h.week), h.today, appeared) }
}

/** Raccourcis de fin d'accueil : collections et pied de page TMDb. */
fun LazyListScope.exploreItems(h: HomeDiscovery, memory: FocusMemory, appeared: MutableSet<String>) {
    item(key = "collections") { CollectionsRow(memory, appeared) }
    item(key = "footer") { HomeFooter() }
}

@Composable
private fun EditorialBlock(
    row: EditorialRow,
    first: Boolean,
    memory: FocusMemory,
    appeared: MutableSet<String>,
    open: (TitleSummary) -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.riseIn("home:ed:${row.id}", appeared), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(Modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (first) {
                Box(
                    Modifier.clip(RoundedCornerShape(50)).background(colors.accent.copy(alpha = 0.16f))
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                ) {
                    LsText(InsightsText.current.editorialKicker, style = type.eyebrow, color = colors.accent, uppercase = true)
                }
            }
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

@Composable
private fun ServicesRow(services: List<StreamingService>, memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.riseIn("home:services", appeared), verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        HomeSectionHeader(DiscoveryText.current.services, ExploreText.current.all, memory, "home:svc:all") {
            nav.go(Route.Services)
        }
        ContentRow(services, key = { it.slug }) { _, s ->
            ServiceCard(s, { nav.go(Route.Service(s.slug)) }, Modifier.focusKey(memory, "home:svc:${s.slug}"), width = 220.dp)
        }
    }
}

@Composable
private fun CollectionsRow(memory: FocusMemory, appeared: MutableSet<String>) {
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val cats = Collections.catalog
    Column(Modifier.riseIn("home:collections", appeared), verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        HomeSectionHeader(ExploreText.current.allCollections, ExploreText.current.allF, memory, "home:coll:all") {
            nav.go(Route.Collections())
        }
        ContentRow(cats, key = { it.id }) { _, c ->
            NamedTile(c.title, { nav.go(Route.Collections(c.id)) }, Modifier.focusKey(memory, "home:coll:${c.id}"), imageUrl = c.folders.firstNotNullOfOrNull { it.cover }, width = 260.dp)
        }
    }
}

@Composable
private fun HomeSectionHeader(title: String, action: String, memory: FocusMemory, key: String, onAction: () -> Unit) {
    val metrics = LocalLsMetrics.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = metrics.gutter),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(title, Modifier.weight(1f), style = LocalLsType.current.rowTitle, maxLines = 1)
        LsButton(action, onAction, Modifier.focusKey(memory, key), kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

/** Attribution TMDb en pied de page de l'accueil (`home.ts` `.foot`). */
@Composable
private fun HomeFooter() {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    LsText(
        "Données films et séries : TMDb. Ce produit utilise l’API TMDb mais n’est ni approuvé ni certifié par TMDb.",
        Modifier.padding(horizontal = metrics.gutter).widthIn(max = 900.dp),
        style = LocalLsType.current.cardMeta,
        color = colors.dim,
    )
}
