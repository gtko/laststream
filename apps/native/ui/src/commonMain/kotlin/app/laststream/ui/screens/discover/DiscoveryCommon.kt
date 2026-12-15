package app.laststream.ui.screens.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.model.Civil
import app.laststream.core.model.CivilDate
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.screens.browse.overlayOf
import app.laststream.ui.screens.browse.subtitleOf
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.focusKey
import kotlinx.coroutines.CancellationException
import kotlin.time.Clock
import kotlin.time.ExperimentalTime

/** Heure murale (ms). Les pages de découverte calculent l'heure et le jour locaux avec [localOffset]. */
@OptIn(ExperimentalTime::class)
fun wallClockMs(): Long = Clock.System.now().toEpochMilliseconds()

/** Décalage du fuseau local (minutes) à l'instant [ms]. */
fun localOffset(ms: Long = wallClockMs()): Int = utcOffsetMinutes(ms)

/** Jour local (calendrier civil) à l'instant [ms]. */
fun localToday(ms: Long = wallClockMs()): CivilDate = Civil.dateOf(ms, localOffset(ms))

/** Minute locale de la journée (0..1439) à l'instant [ms]. */
fun localMinute(ms: Long = wallClockMs()): Int = Civil.minuteOfDay(ms, localOffset(ms))

/** Chargement d'une page : en cours, prêt, ou en échec (avec « Réessayer »). */
@Stable
class Load<T> internal constructor() {
    var value by mutableStateOf<T?>(null)
        internal set
    var error by mutableStateOf<Throwable?>(null)
        internal set
    internal var attempt by mutableIntStateOf(0)
    val loading: Boolean get() = value == null && error == null
    fun retry() {
        error = null
        attempt++
    }
}

/** Charge [block] une fois par [key] (et à chaque « Réessayer »). L'annulation remonte, toute autre erreur est gardée. */
@Composable
fun <T> rememberLoad(vararg key: Any?, block: suspend () -> T): Load<T> {
    val state = remember(*key) { Load<T>() }
    LaunchedEffect(state, state.attempt) {
        if (state.value != null) return@LaunchedEffect
        try {
            state.value = block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            state.error = e
        }
    }
    return state
}

/** En-tête d'une page de service ou de collection (`.svc-head`) : sur-titre en capitales, titre, phrase, actions. */
@Composable
fun PageHead(title: String, modifier: Modifier = Modifier, eyebrow: String? = null, lead: String? = null, actions: (@Composable () -> Unit)? = null) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (eyebrow != null) LsText(eyebrow, style = type.eyebrow.copy(fontSize = 13.sp, letterSpacing = 0.06.em), color = colors.muted, uppercase = true)
        PageTitle(title, LocalCatalogCache.current.appeared, gutter = false)
        if (lead != null) LsText(lead, style = type.body15.copy(fontSize = 17.sp), color = colors.muted, maxLines = 3)
        if (actions != null) Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) { actions() }
    }
}

/** Titre de section (`.row-title`). */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    LsText(text, modifier, style = LocalLsType.current.rowTitle, maxLines = 1)
}

/** Encadré d'information (`.row-msg` dans un cadre) : liste vide, erreur douce. */
@Composable
fun InfoBox(text: String, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(12.dp)
    Box(modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(24.dp)) {
        LsText(text, style = LocalLsType.current.body15, color = colors.muted)
    }
}

/**
 * Page en grille (`.lib-grid`) : en-tête sur toute la largeur, puis affiches. Même gabarit que Ma liste (cases de 150 dp,
 * 104 sur téléphone), marges de page et place des barres de la coque.
 */
@Composable
fun GridPage(modifier: Modifier = Modifier, cell: Dp? = null, content: LazyGridScope.() -> Unit) {
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val g = metrics.gutter
    LazyVerticalGrid(
        GridCells.Adaptive(cell ?: if (metrics.isMobile) 104.dp else 150.dp),
        modifier.fillMaxSize(),
        state = rememberLazyGridState(),
        contentPadding = PaddingValues(start = g, end = g, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 10.dp else 18.dp),
        verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 18.dp else 26.dp),
        content = content,
    )
}

/** Ligne pleine largeur d'une [GridPage]. */
fun LazyGridScope.fullLine(key: String, content: @Composable () -> Unit) {
    item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }
}

/** Affiches d'une grille ; une carte ouvre la fiche. Clés de focus `[prefix]:type:id`. */
fun LazyGridScope.posterItems(items: List<TitleSummary>, memory: FocusMemory, prefix: String) {
    items(items, key = { "$prefix:${it.type}:${it.id}" }) { PosterTile(it, memory, prefix) }
}

@Composable
private fun PosterTile(it: TitleSummary, memory: FocusMemory, prefix: String) {
    val nav = LocalNavigator.current
    PosterCard(
        it.title, it.posterUrl, { nav.go(Route.Detail(it.type, it.id)) },
        Modifier.fillMaxWidth().focusKey(memory, "$prefix:${it.type}:${it.id}"),
        subtitle = subtitleOf(it), overlay = overlayOf(it), width = Dp.Unspecified,
    )
}
