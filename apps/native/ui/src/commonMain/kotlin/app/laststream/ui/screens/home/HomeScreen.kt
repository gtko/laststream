package app.laststream.ui.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.Hero
import app.laststream.ui.design.HeroButtons
import app.laststream.ui.design.HeroDots
import app.laststream.ui.design.HeroSlide
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.design.PerfProbe
import app.laststream.ui.design.PerfZones
import app.laststream.ui.design.RecompositionProbe
import app.laststream.ui.screens.browse.RowsError
import app.laststream.ui.screens.browse.SkeletonRows
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.cardKey
import app.laststream.ui.screens.browse.formatScore
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.detail.CardPreviewOverlayHost
import app.laststream.ui.screens.detail.TrailerPlayerOverlay
import app.laststream.ui.screens.detail.TrailerSelector
import app.laststream.ui.screens.social.HomeFriendsRow
import app.laststream.ui.screens.sources.withSourceRows
import app.laststream.ui.shell.AppLifecycle
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Durée d'une diapositive de la une (hero.ts `HERO_MS`). */
private const val HERO_MS = 10_000L

/** Clé de focus des boutons de la une : on revient toujours sur Lecture. */
private const val HERO_KEY = "hero:play"

/**
 * Accueil (home.ts) : la une en carrousel (`Hero`, 8 titres, 10 s par diapositive, arrêt quand elle a le focus), « Reprendre
 * la lecture » (suivi en direct du compte), puis les rangées du serveur qui apparaissent en glissant ; squelettes pendant
 * le chargement. Focus initial : Lecture de la une. La bibliothèque est relue à chaque arrivée sur l'accueil et au retour
 * de l'app au premier plan.
 */
@Composable
fun HomeScreen() {
    RecompositionProbe(PerfZones.HOME)
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val cache = LocalCatalogCache.current
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val scope = rememberCoroutineScope()
    val memory = rememberFocusMemory()
    val rows = cache.home
    var failed by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val resumes by AppLifecycle.resumes.collectAsState()
    LaunchedEffect(resumes) { runCatching { graph.library.refresh() } }
    LaunchedEffect(attempt) {
        if (rows != null) return@LaunchedEffect
        failed = null
        try {
            cache.home = graph.catalog.home()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            failed = e
        }
    }
    // Repère de mesure du démarrage (docs/performance.md) : première image complète de l'accueil avec ses rangées.
    LaunchedEffect(rows != null) {
        if (rows != null && PerfProbe.onMark != null) {
            withFrameNanos { }
            withFrameNanos { }
            PerfProbe.mark("home")
        }
    }
    val continueItems by graph.library.continueWatching.collectAsState()
    val heroItems = rows?.firstOrNull { it.style == RowStyle.Hero }?.items.orEmpty()
    val serverRows = withSourceRows(rows?.filter { it.style != RowStyle.Hero && it.id != "continue" && it.items.isNotEmpty() }.orEmpty())
    val continueRow = remember(continueItems, t) { HomeRow("continue", t.s.continueWatching, continueItems, RowStyle.Continue) }
    val myList by graph.library.myList.collectAsState()
    val later = remember(myList) { laterRow(myList, InsightsText.current.watchLater) }
    val auth by graph.auth.state.collectAsState()
    val kid = (auth as? AuthState.SignedIn)?.profile?.kid == true
    val discovery = rememberHomeDiscovery(kid)

    val playFocus = memory.requester(HERO_KEY)
    val retry = remember { FocusRequester() }
    RestoreFocus(memory, ready = rows != null || failed != null) {
        when {
            failed != null -> retry
            heroItems.isNotEmpty() -> playFocus
            else -> (if (continueItems.isNotEmpty()) continueRow else serverRows.firstOrNull())
                ?.let { r -> r.items.firstOrNull()?.let { memory.requester(cardKey(r.id, it)) } }
        }
    }

    val open: (TitleSummary) -> Unit = { nav.go(Route.Detail(it.type, it.id)) }
    val play: (TitleSummary) -> Unit = {
        nav.go(Route.Player(PlayRequest(it, it.resumeSeason, it.resumeEpisode, it.resumePositionSec ?: 0.0)))
    }
    var heroTrailer by remember { mutableStateOf<Pair<String, List<app.laststream.core.model.TrailerVideo>>?>(null) }
    var selectedHeroTrailer by remember { mutableStateOf<app.laststream.core.model.TrailerVideo?>(null) }
    CardPreviewOverlayHost(onOpen = open) {
        LazyColumn(
            Modifier.fillMaxSize(),
            state = rememberLazyListState(),
            contentPadding = PaddingValues(bottom = insets.bottom + 96.dp),
            verticalArrangement = Arrangement.spacedBy(metrics.rowsGap),
        ) {
            when {
                rows == null && failed == null -> {
                    item(key = "hero-sk") { HeroSkeleton() }
                    item(key = "rows-sk") { SkeletonRows(2) }
                }
                rows == null -> {
                    item(key = "hero-sk") { HeroSkeleton() }
                    item(key = "err") { RowsError(t.catalogDown, t.s.retry, retry) { attempt++ } }
                }
                else -> {
                    if (heroItems.isNotEmpty()) {
                        item(key = "hero") {
                            HomeHero(
                                heroItems, playFocus,
                                onFocus = { memory.note(HERO_KEY) },
                                onPlay = play,
                                onInfo = open,
                                onTrailer = { title, trailers ->
                                    heroTrailer = title to trailers
                                    selectedHeroTrailer = trailers.first()
                                },
                            )
                        }
                    }
                    if (continueItems.isNotEmpty()) {
                        item(key = "continue") {
                            TitleRow(
                                continueRow, memory, onOpen = open, onPlay = play,
                                onRemove = { scope.launch { runCatching { graph.library.removeFromContinue(it) } } },
                                modifier = Modifier.riseIn("home:continue", cache.appeared),
                            )
                        }
                    }
                    later?.let { r -> item(key = "later") { TitleRow(r, memory, onOpen = open, modifier = Modifier.riseIn("home:later", cache.appeared)) } }
                    item(key = "friends") { HomeFriendsRow(memory, Modifier.riseIn("home:friends", cache.appeared)) }
                    item(key = "channels") { HomeChannelsRow(kid, memory, Modifier.riseIn("home:channels", cache.appeared)) }
                    items(serverRows.take(2), key = { it.id }) { row ->
                        TitleRow(row, memory, onOpen = open, modifier = Modifier.riseIn("home:${row.id}", cache.appeared))
                    }
                    editorialItems(discovery, memory, cache.appeared, open)
                    items(serverRows.drop(2), key = { it.id }) { row ->
                        TitleRow(row, memory, onOpen = open, modifier = Modifier.riseIn("home:${row.id}", cache.appeared))
                    }
                    exploreItems(discovery, memory, cache.appeared)
                }
            }
        }
        val activeHero = heroTrailer
        val currentHero = selectedHeroTrailer
        if (activeHero != null && currentHero != null) {
            TrailerPlayerOverlay(
                title = activeHero.first,
                trailers = activeHero.second,
                selected = currentHero,
                onSelect = { selectedHeroTrailer = it },
                onClose = { heroTrailer = null; selectedHeroTrailer = null },
            )
        }
    }
}

/** Hauteur de la une : 56,25 % de la largeur de l'écran, 600 dp au moins (520 sur tablette) ; bandeau sur téléphone. */
@Composable
private fun heroHeight(): androidx.compose.ui.unit.Dp {
    val metrics = LocalLsMetrics.current
    val vw = LocalLsScreen.current?.width ?: 1280.dp
    return if (metrics.isMobile) metrics.topbarHeight + vw * 0.5625f + 150.dp
    else maxOf(vw * 0.5625f, if (metrics.layout == LsLayout.Tablet) 520.dp else 600.dp)
}

@Composable
private fun HeroSkeleton() {
    LsSkeleton(Modifier.fillMaxWidth().height(heroHeight()), radius = 0.dp, shimmer = rememberShimmer())
}

/** La une en carrousel : diapositive courante, pastilles numérotées, boutons Lecture / Bande-annonce / Plus d'infos. */
@Composable
private fun HomeHero(
    items: List<TitleSummary>,
    playFocus: FocusRequester,
    onFocus: () -> Unit,
    onPlay: (TitleSummary) -> Unit,
    onInfo: (TitleSummary) -> Unit,
    onTrailer: (String, List<app.laststream.core.model.TrailerVideo>) -> Unit = { _, _ -> },
) {
    val graph = LocalAppGraph.current
    val cache = LocalCatalogCache.current
    val t = ShellText.current
    var index by rememberSaveable { mutableIntStateOf(0) }
    if (index >= items.size) index = 0
    var focused by remember { mutableStateOf(false) }
    val current = items[index]
    // Genres, durée et âge du titre affiché, chargés à la demande (comme `getDetail` du web pour la une).
    LaunchedEffect(current.type, current.id) {
        val key = "${current.type}:${current.id}"
        if (key !in cache.heroDetails) runCatching { graph.catalog.detail(current.type, current.id) }.getOrNull()?.let { cache.heroDetails[key] = it }
        // Le titre suivant aussi, pour qu'il arrive complet.
        items.getOrNull((index + 1) % items.size)?.let { next ->
            val k = "${next.type}:${next.id}"
            if (k !in cache.heroDetails) runCatching { graph.catalog.detail(next.type, next.id) }.getOrNull()?.let { cache.heroDetails[k] = it }
        }
    }
    LaunchedEffect(index, focused, items.size) {
        if (focused || items.size < 2) return@LaunchedEffect
        delay(HERO_MS)
        index = (index + 1) % items.size
    }
    val detail = cache.heroDetails["${current.type}:${current.id}"]
    val heroTrailers = remember(detail, app.laststream.core.i18n.Strings.current.code) {
        detail?.let { TrailerSelector.candidates(it, app.laststream.core.i18n.Strings.current.code) }.orEmpty()
    }
    val slide = heroSlide(current, index, detail, t)
    BoxWithConstraints(Modifier.fillMaxWidth().onFocusChanged { focused = it.hasFocus; if (it.hasFocus) onFocus() }) {
        Hero(
            slide,
            dots = if (items.size > 1) ({ HeroDots(items.size, index, { index = it }) }) else null,
        ) {
            HeroButtons(
                onPlay = { onPlay(current) },
                onInfo = { onInfo(current) },
                onTrailer = heroTrailers.takeIf { it.isNotEmpty() }?.let { list -> { onTrailer(current.title, list) } },
                trailerEnabled = heroTrailers.isNotEmpty(),
                playLabel = t.heroPlay,
                trailerLabel = t.s.trailer,
                infoLabel = t.s.moreInfo,
                playFocus = playFocus,
            )
        }
    }
}

/** Diapositive de la une pour un titre : « Tendance n°1 · Film », année, genres, durée, âge, note et appréciation. */
private fun heroSlide(it: TitleSummary, index: Int, d: TitleDetail?, t: ShellText): HeroSlide {
    val runtime = d?.runtimeMin?.takeIf { m -> m > 0 }?.let { m -> if (m >= 60) "${m / 60} h ${(m % 60).toString().padStart(2, '0')}" else "$m min" }
    val meta = listOfNotNull(it.year?.toString(), d?.genres?.take(2)?.joinToString(" · ")?.ifEmpty { null }, runtime)
    val cert = d?.certification?.takeIf { c -> c.isNotBlank() }?.let { c -> if (c.all { ch -> ch.isDigit() }) "-$c" else c }
    val score = it.rating?.takeIf { r -> r > 0 }
    return HeroSlide(
        key = "${it.type}:${it.id}",
        title = it.title,
        eyebrow = t.trendingRank(index + 1, it.type == MediaType.Series),
        meta = meta,
        cert = cert,
        score = score?.let(::formatScore),
        scoreValue = score,
        scoreLabel = score?.let(t::scoreLabel),
        description = it.overview,
        backdropUrl = it.backdropUrl,
        logoUrl = it.logoUrl,
    )
}
