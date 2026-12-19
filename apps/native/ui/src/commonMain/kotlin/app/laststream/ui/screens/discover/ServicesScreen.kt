package app.laststream.ui.screens.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.shell.LocalCatalogCache
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsChip
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory

/** Couleur « #RRGGBB » d'un service (gris si illisible). */
fun hexColor(hex: String): Color {
    val v = hex.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16) ?: return Color(0xFF2A2735)
    return Color(0xFF000000 or v)
}

/** Pays du profil (Réglages › Langues et région), pour « Disponibles en France ». */
@Composable
internal fun profileRegion(): String {
    val graph = LocalAppGraph.current
    val auth by graph.auth.state.collectAsState()
    val pid = (auth as? AuthState.SignedIn)?.profile?.id
    return remember(pid) { pid?.let { graph.settings.get("laststream.region.$it") } ?: graph.settings.get("laststream.region") ?: "FR" }
}

/**
 * Services de streaming (web : services.ts `showServices`) : titre, « Disponibles en France », puis la grille des tuiles
 * de service (`.services-grid` : cases de 260 dp, 150 sur téléphone, logo TMDB sur la couleur du service).
 */
@Composable
fun ServicesScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val memory = rememberFocusMemory()
    val load = rememberLoad(Unit) { graph.discovery.services() }
    val list = load.value.orEmpty()
    val mobile = LocalLsMetrics.current.isMobile
    RestoreFocus(memory, list.isNotEmpty()) { list.firstOrNull()?.let { memory.requester("svc:${it.slug}") } }
    GridPage(cell = if (mobile) 150.dp else 260.dp) {
        fullLine("head") { ServicesHead(DiscoveryText.current.services, ExploreText.current.availableIn(profileRegion()), null, null) }
        if (load.error != null) fullLine("error") { LoadGate(load, ExploreText.current.servicesDown) {} }
        items(list, key = { "svc:${it.slug}" }) { s ->
            ServiceTile(s, { nav.go(Route.Service(s.slug)) }, Modifier.focusKey(memory, "svc:${s.slug}"), gridHeight = true)
        }
    }
}

/**
 * En-tête d'une page service (`.svc-head`) : dégradé de la couleur du service vers le fond, logo 112 dp (72 sur téléphone),
 * surtitre et titre ; [eyebrowFirst] : surtitre au-dessus du titre (page d'un service), dessous sinon (liste).
 */
@Composable
private fun ServicesHead(title: String, eyebrow: String, color: Color?, logo: String?, eyebrowFirst: Boolean = false, actions: (@Composable () -> Unit)? = null) {
    val colors = LocalLsColors.current
    val d = servicesHeadDims(LocalLsMetrics.current.isMobile)
    val tint = color ?: colors.line2
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(d.radius))
            .background(Brush.linearGradient(listOf(tint, lerp(tint, colors.bg, 0.6f), colors.bg)))
            .background(Brush.verticalGradient(0.4f to colors.bg.copy(alpha = 0f), 1f to colors.bg))
            .padding(horizontal = d.padX, vertical = d.padY),
        horizontalArrangement = Arrangement.spacedBy(d.padX),
        verticalAlignment = Alignment.Bottom,
    ) {
        if (logo != null) {
            val shape = RoundedCornerShape(d.logoRadius)
            LsImage(logo, null, Modifier.size(d.logo).shadow(20.dp, shape).clip(shape))
        }
        ServicesHeadText(title, eyebrow, eyebrowFirst, actions)
    }
}

/** Mesures de l'en-tête d'un service : téléphone ou bureau / TV. */
internal data class ServicesHeadDims(val radius: Dp, val padX: Dp, val padY: Dp, val logo: Dp, val logoRadius: Dp)

internal fun servicesHeadDims(mobile: Boolean): ServicesHeadDims =
    if (mobile) ServicesHeadDims(16.dp, 16.dp, 20.dp, 72.dp, 16.dp) else ServicesHeadDims(22.dp, 28.dp, 32.dp, 112.dp, 24.dp)

/** Surtitre (au-dessus ou au-dessous), titre de page et actions de l'en-tête. */
@Composable
private fun ServicesHeadText(title: String, eyebrow: String, eyebrowFirst: Boolean, actions: (@Composable () -> Unit)?) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val eb: @Composable () -> Unit = { LsText(eyebrow, style = type.eyebrow.copy(fontSize = 13.sp, letterSpacing = 0.08.em), color = colors.muted, uppercase = true) }
        if (eyebrowFirst) eb()
        PageTitle(title, LocalCatalogCache.current.appeared, gutter = false)
        if (!eyebrowFirst) eb()
        actions?.invoke()
    }
}

/** Page d'un service (web : services.ts, page service) : « Disponible sur … », Films / Séries, puis ses rangées (top, nouveautés, genres). */
@Composable
fun ServiceScreen(slug: String) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val d = DiscoveryText.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    var series by rememberSaveable(slug) { androidx.compose.runtime.mutableStateOf(false) }
    val media = if (series) MediaType.Series else MediaType.Movie
    val svc = rememberLoad(slug) { listOfNotNull(graph.discovery.services().firstOrNull { it.slug == slug }) }
    val rows = rememberLoad(slug, media) { graph.discovery.serviceRows(slug, media) }
    RestoreFocus(memory) { memory.requester("svc:tab:0") }
    PageColumn {
        item(key = "head") {
            val s: StreamingService? = svc.value?.firstOrNull()
            Box(Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) {
                ServicesHead(text.availableOn(s?.name ?: slug), d.services, s?.let { hexColor(it.color) }, s?.logoUrl, eyebrowFirst = true) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        LsChip(d.films, !series, { series = false }, Modifier.focusKey(memory, "svc:tab:0"))
                        LsChip(d.seriesLabel, series, { series = true }, Modifier.focusKey(memory, "svc:tab:1"))
                    }
                }
            }
        }
        item(key = "rows:$series") {
            LoadGate(rows, text.folderEmpty) { list -> if (list.isEmpty()) InfoBox(text.folderEmpty, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
        }
        rows.value.orEmpty().forEach { row ->
            item(key = "row:$series:${row.id}") {
                TitleRow(row.copy(title = text.serviceRow(row.id)), memory, { nav.go(Route.Detail(it.type, it.id)) })
            }
        }
    }
}
