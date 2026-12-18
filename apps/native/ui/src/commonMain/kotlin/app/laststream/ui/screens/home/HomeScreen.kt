package app.laststream.ui.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.HomeRow
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.PerfProbe
import app.laststream.ui.design.PerfZones
import app.laststream.ui.design.RecompositionProbe
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.CardContextOverlayHost
import app.laststream.ui.screens.browse.RowMessage
import app.laststream.ui.screens.browse.SkeletonRows
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.cardKey
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.detail.CardPreviewOverlayHost
import app.laststream.ui.screens.detail.TrailerPlayerOverlay
import app.laststream.ui.screens.social.HomeFriendsRow
import app.laststream.ui.screens.sources.withSourceRows
import app.laststream.ui.shell.AppLifecycle
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Clé de focus des boutons de la une : on revient toujours sur Lecture. */
private const val HERO_KEY = "hero:play"

/**
 * Accueil (home.ts) : bandeaux annonce/mise à jour, la une en carrousel avec bande-annonce vidéo optionnelle,
 * filtres rapides et personnalisation des rangées, menu contextuel complet sur les cartes, et bascule hors-ligne.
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
    val listState = rememberLazyListState()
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
    LaunchedEffect(rows != null) {
        if (rows != null && PerfProbe.onMark != null) {
            withFrameNanos { }
            withFrameNanos { }
            PerfProbe.mark("home")
        }
    }
    val auth by graph.auth.state.collectAsState()
    val profile = (auth as? AuthState.SignedIn)?.profile
    val kid = profile?.kid == true
    val layoutStore = remember(graph.settings, profile?.id) { HomeLayoutStore(graph.settings, profile?.id) }
    var layoutConfig by remember(layoutStore) { mutableStateOf(layoutStore.load()) }
    var showCustomize by remember { mutableStateOf(false) }
    val bannerStore = remember(graph.settings) { HomeBannerStore(graph.settings) }
    var activeAnnouncement by remember(bannerStore) {
        mutableStateOf(bannerStore.pickAnnouncement(bannerStore.readStoredAnnouncements()))
    }
    var activeUpdate by remember(bannerStore) {
        mutableStateOf(bannerStore.activeUpdate(bannerStore.readStoredUpdate()))
    }
    var hiddenKeys by remember(profile?.id) { mutableStateOf<Set<String>>(emptySet()) }
    LaunchedEffect(profile?.id) {
        hiddenKeys = runCatching { graph.watched.hidden().map { HomeLayoutEngine.titleKey(it) }.toSet() }.getOrDefault(emptySet())
    }
    val downloads by graph.downloads.items.collectAsState()
    val offlineEntries = remember(downloads) { OfflineHomeLogic.completedEntries(downloads) }
    val offlineKeys = remember(downloads) { OfflineHomeLogic.offlineTitleKeys(downloads) }
    val continueItems by graph.library.continueWatching.collectAsState()
    val myList by graph.library.myList.collectAsState()
    val rawHeroItems = rows?.firstOrNull { it.style == RowStyle.Hero }?.items.orEmpty()
    val heroItems = remember(rawHeroItems, hiddenKeys) {
        rawHeroItems.filterNot { HomeLayoutEngine.titleKey(it) in hiddenKeys }
    }
    val rawServerRows = withSourceRows(rows?.filter { it.style != RowStyle.Hero && it.id != "continue" && it.items.isNotEmpty() }.orEmpty())
    val filter = layoutConfig.quickFilter
    val continueRow = remember(continueItems, filter, hiddenKeys, offlineKeys, t) {
        HomeRow("continue", t.s.continueWatching, HomeLayoutEngine.filterTitles(continueItems, filter, hiddenKeys, offlineKeys), RowStyle.Continue)
    }
    val later = remember(myList, filter, hiddenKeys, offlineKeys) {
        laterRow(HomeLayoutEngine.filterTitles(myList, filter, hiddenKeys, offlineKeys), InsightsText.current.watchLater)
    }
    val serverRows = remember(rawServerRows, filter, hiddenKeys, offlineKeys) {
        rawServerRows.mapNotNull { r ->
            HomeLayoutEngine.filterTitles(r.items, filter, hiddenKeys, offlineKeys).takeIf { it.isNotEmpty() }?.let { r.copy(items = it) }
        }
    }
    val catalogPool = remember(rawServerRows, myList, continueItems) { rawServerRows.flatMap { it.items } + myList + continueItems }
    val customRows = remember(layoutConfig.customRows, catalogPool, filter, hiddenKeys, offlineKeys) {
        layoutConfig.customRows.associate { def ->
            val built = HomeLayoutEngine.buildCustomHomeRow(def, catalogPool)
            def.id to built.copy(items = HomeLayoutEngine.filterTitles(built.items, filter, hiddenKeys, offlineKeys))
        }
    }
    val discovery = rememberHomeDiscovery(kid)
    val playFocus = memory.requester(HERO_KEY)
    val retry = remember { FocusRequester() }
    RestoreFocus(memory, ready = rows != null || failed != null) {
        when {
            failed != null -> retry
            heroItems.isNotEmpty() -> playFocus
            else -> (if (continueRow.items.isNotEmpty()) continueRow else serverRows.firstOrNull())
                ?.let { r -> r.items.firstOrNull()?.let { memory.requester(cardKey(r.id, it)) } }
        }
    }
    val open: (TitleSummary) -> Unit = { nav.go(Route.Detail(it.type, it.id)) }
    val play: (TitleSummary) -> Unit = {
        nav.go(Route.Player(PlayRequest(it, it.resumeSeason, it.resumeEpisode, it.resumePositionSec ?: 0.0)))
    }
    var heroTrailer by remember { mutableStateOf<Pair<String, List<TrailerVideo>>?>(null) }
    var selectedHeroTrailer by remember { mutableStateOf<TrailerVideo?>(null) }
    val updateLayout: (HomeLayoutConfig) -> Unit = { next -> layoutConfig = next; layoutStore.save(next) }
    val availableIds = remember(serverRows) {
        listOf("continue", "later", "friends", "channels") + serverRows.take(2).map { it.id } + listOf("editorial") + serverRows.drop(2).map { it.id }
    }
    val rowLabels = remember(serverRows, t) { buildHomeRowLabels(serverRows, t) }

    CardContextOverlayHost(
        onHiddenChanged = { title, hidden ->
            val key = HomeLayoutEngine.titleKey(title)
            hiddenKeys = if (hidden) hiddenKeys + key else hiddenKeys - key
        },
    ) {
        CardPreviewOverlayHost(onOpen = open) {
            LazyColumn(
                Modifier.fillMaxSize(),
                state = listState,
                contentPadding = PaddingValues(bottom = insets.bottom + 96.dp),
                verticalArrangement = Arrangement.spacedBy(metrics.rowsGap),
            ) {
                if (activeAnnouncement != null || activeUpdate != null) {
                    item(key = "banners") {
                        HomeBannersSlot(
                            announcement = activeAnnouncement,
                            updateNotice = activeUpdate,
                            onDismissAnnouncement = { id ->
                                bannerStore.dismissAnnouncement(id)
                                activeAnnouncement = bannerStore.pickAnnouncement(bannerStore.readStoredAnnouncements())
                            },
                            onSnoozeUpdate = { v -> bannerStore.snoozeUpdate(v); activeUpdate = null },
                        )
                    }
                }
                when {
                    rows == null && failed == null -> {
                        item(key = "hero-sk") { HeroSkeleton() }
                        item(key = "rows-sk") { SkeletonRows(2) }
                    }
                    rows == null -> {
                        item(key = "offline") {
                            OfflineHomeView(
                                entries = offlineEntries,
                                retryFocus = retry,
                                memory = memory,
                                actions = OfflineHomeActions({ nav.go(Route.Player(it)) }, { attempt++ }, { nav.go(Route.Settings) }, { nav.go(Route.Downloads) }),
                                modifier = Modifier.padding(top = insets.top + metrics.topbarHeight + 20.dp),
                                noNetwork = false,
                            )
                        }
                    }
                    else -> {
                        if (heroItems.isNotEmpty()) {
                            item(key = "hero") {
                                HomeHero(
                                    items = heroItems, playFocus = playFocus, onFocus = { memory.note(HERO_KEY) },
                                    onPlay = play, onInfo = open, kid = kid,
                                    isHeroInView = { listState.firstVisibleItemIndex == 0 },
                                    overlayOpen = heroTrailer != null || showCustomize,
                                    onTrailer = { title, trailers -> heroTrailer = title to trailers; selectedHeroTrailer = trailers.first() },
                                )
                            }
                        }
                        item(key = "quick-filters") {
                            HomeQuickFilterBar(
                                active = layoutConfig.quickFilter,
                                onSelect = { updateLayout(HomeLayoutEngine.setQuickFilter(layoutConfig, it)) },
                                showCustomize = !kid,
                                onOpenCustomize = { showCustomize = true },
                            )
                        }
                        if (layoutConfig.quickFilter == HomeQuickFilter.Offline) {
                            offlineQuickFilterItems(offlineEntries, memory) { nav.go(Route.Player(it)) }
                        } else {
                            homeOrderedItems(
                                HomeOrderedContext(
                                    visibleIds = HomeLayoutEngine.visibleOrder(layoutConfig, availableIds),
                                    continueRow = continueRow, later = later, serverById = serverRows.associateBy { it.id },
                                    customById = customRows, discovery = discovery, kid = kid, memory = memory,
                                    appeared = cache.appeared, onOpen = open, onPlay = play,
                                    onRemoveContinue = { item -> scope.launch { runCatching { graph.library.removeFromContinue(item) } } },
                                ),
                            )
                            exploreItems(discovery, memory, cache.appeared)
                        }
                    }
                }
            }
            val activeHero = heroTrailer
            val currentHero = selectedHeroTrailer
            if (activeHero != null && currentHero != null) {
                TrailerPlayerOverlay(
                    title = activeHero.first, trailers = activeHero.second, selected = currentHero,
                    onSelect = { selectedHeroTrailer = it },
                    onClose = { heroTrailer = null; selectedHeroTrailer = null },
                )
            }
            HomeCustomizeSheet(
                visible = showCustomize, config = layoutConfig, availableIds = availableIds,
                rowLabels = rowLabels, onUpdate = updateLayout, onDismiss = { showCustomize = false },
            )
        }
    }
}

private data class HomeOrderedContext(
    val visibleIds: List<String>,
    val continueRow: HomeRow,
    val later: HomeRow?,
    val serverById: Map<String, HomeRow>,
    val customById: Map<String, HomeRow>,
    val discovery: HomeDiscovery,
    val kid: Boolean,
    val memory: FocusMemory,
    val appeared: MutableSet<String>,
    val onOpen: (TitleSummary) -> Unit,
    val onPlay: (TitleSummary) -> Unit,
    val onRemoveContinue: (TitleSummary) -> Unit,
)

private fun buildHomeRowLabels(serverRows: List<HomeRow>, t: ShellText): Map<String, String> = buildMap {
    val en = Strings.current.code == "en"
    put("continue", t.s.continueWatching)
    put("later", InsightsText.current.watchLater)
    put("friends", if (en) "Friends" else "Amis")
    put("channels", if (en) "My channels" else "Mes chaînes")
    put("editorial", if (en) "Editorial & services" else "Sélection & services")
    serverRows.forEach { put(it.id, it.title) }
}

private fun LazyListScope.homeOrderedItems(ctx: HomeOrderedContext) {
    ctx.visibleIds.forEach { id ->
        when (id) {
            "continue" -> if (ctx.continueRow.items.isNotEmpty()) {
                item(key = "continue") {
                    TitleRow(
                        ctx.continueRow, ctx.memory,
                        onOpen = ctx.onOpen, onPlay = ctx.onPlay, onRemove = ctx.onRemoveContinue,
                        modifier = Modifier.riseIn("home:continue", ctx.appeared),
                    )
                }
            }
            "later" -> ctx.later?.let { r ->
                item(key = "later") { TitleRow(r, ctx.memory, onOpen = ctx.onOpen, modifier = Modifier.riseIn("home:later", ctx.appeared)) }
            }
            "friends" -> item(key = "friends") { HomeFriendsRow(ctx.memory, Modifier.riseIn("home:friends", ctx.appeared)) }
            "channels" -> item(key = "channels") { HomeChannelsRow(ctx.kid, ctx.memory, Modifier.riseIn("home:channels", ctx.appeared)) }
            "editorial" -> editorialItems(ctx.discovery, ctx.memory, ctx.appeared, ctx.onOpen)
            else -> {
                val row = ctx.serverById[id] ?: ctx.customById[id]
                if (row != null && row.items.isNotEmpty()) {
                    item(key = id) { TitleRow(row, ctx.memory, onOpen = ctx.onOpen, modifier = Modifier.riseIn("home:$id", ctx.appeared)) }
                }
            }
        }
    }
}

private fun LazyListScope.offlineQuickFilterItems(
    entries: List<OfflineTitleEntry>,
    memory: FocusMemory,
    onPlay: (PlayRequest) -> Unit,
) {
    if (entries.isEmpty()) {
        item(key = "offline-empty") {
            val en = Strings.current.code == "en"
            RowMessage(if (en) "No downloaded titles available offline." else "Aucun titre téléchargé disponible hors-ligne.")
        }
    } else {
        item(key = "offline-row") {
            val row = HomeRow(
                id = "offline",
                title = if (Strings.current.code == "en") "Downloaded" else "Téléchargés",
                items = entries.map { it.title },
                style = RowStyle.Posters,
            )
            TitleRow(row, memory, onOpen = { t -> onPlay(PlayRequest(t)) })
        }
    }
}
