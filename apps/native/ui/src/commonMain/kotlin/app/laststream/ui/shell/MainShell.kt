package app.laststream.ui.shell

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import app.laststream.ui.design.PerfZones
import app.laststream.ui.design.RecompositionProbe
import kotlinx.coroutines.delay
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.Account
import app.laststream.core.model.MediaType
import app.laststream.core.model.Profile
import app.laststream.ui.design.CardOriginTracker
import app.laststream.ui.design.LocalCardOriginTracker
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsTabBar
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.Rail
import app.laststream.ui.design.RailEntry
import app.laststream.ui.design.RailScaffold
import app.laststream.ui.design.dpad
import app.laststream.ui.design.isBackOrBackspace
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.auth.profileColor
import app.laststream.ui.screens.browse.BrowseScreen
import app.laststream.ui.screens.detail.DetailScreen
import app.laststream.ui.screens.detail.pageContentTransform
import app.laststream.ui.screens.discover.DocumentairesScreen
import app.laststream.ui.screens.home.HomeScreen
import app.laststream.ui.screens.library.LibraryScreen
import app.laststream.ui.screens.player.LocalMiniPlayer
import app.laststream.ui.screens.player.MiniCorner
import app.laststream.ui.screens.player.MiniPlayerHost
import app.laststream.ui.screens.player.MiniPlayerLogic
import app.laststream.ui.screens.player.MiniPlayerState
import app.laststream.ui.screens.player.PlayerScreen
import app.laststream.ui.screens.search.SearchScreen
import app.laststream.ui.screens.settings.SettingsScreen
import app.laststream.core.i18n.DiscoveryText
import app.laststream.ui.screens.streaming.StreamingScreen
import app.laststream.ui.screens.tv.LivePlayerScreen
import app.laststream.ui.screens.tv.TvScreen
import app.laststream.ui.screens.social.ConversationScreen
import app.laststream.ui.screens.social.EnsembleScreen
import app.laststream.ui.screens.social.ForumScreen
import app.laststream.ui.screens.social.FriendProfileScreen
import app.laststream.ui.screens.social.FriendsWallScreen
import app.laststream.ui.screens.social.party.PartyScreen
import app.laststream.ui.screens.sources.SourcesScreen
import app.laststream.ui.screens.sources.AddonFicheScreen
import app.laststream.core.model.AddonRefs
import app.laststream.ui.screens.downloads.DownloadsScreen
import app.laststream.core.i18n.SourcesText
import kotlinx.coroutines.launch
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/** Fenêtre du double appui sur Retour pour quitter depuis l'accueil (webosKeys.ts `EXIT_WINDOW_MS`). */
private const val EXIT_WINDOW_MS = 2500L

/** Entrées du rail : celles du web qui ont une page dans l'app (tvRail.ts `railEntries`, même ordre). */
private fun railEntries(t: ShellText, streaming: Boolean, tv: Boolean): List<RailEntry> = listOfNotNull(
    RailEntry("search", t.s.search, LsIcons.Search),
    RailEntry("home", t.s.home, LsIcons.Home),
    RailEntry("tonight", DiscoveryText.current.tonight, LsIcons.Dice, accent = true),
    RailEntry("series", t.s.series, LsIcons.Layers),
    RailEntry("films", t.s.movies, LsIcons.Film),
    RailEntry("scenes", DiscoveryText.current.scenes, LsIcons.Star),
    if (tv) RailEntry("tv", TvStrings.current.tv, LsIcons.Tv) else null,
    if (streaming) RailEntry("streaming", TvStrings.current.streaming, LsIcons.Party) else null,
    RailEntry("documentaires", t.s.documentaries, LsIcons.Compass),
    RailEntry("ensemble", SocialStrings.current.ensemble, LsIcons.Users),
    RailEntry("friends", SocialStrings.current.friends, LsIcons.Forum),
    RailEntry("library", t.s.myList, LsIcons.List),
    RailEntry("downloads", SourcesText.current.downloads, LsIcons.Download),
)

/** Onglets du téléphone (home.ts `tabbar`) : Accueil, Rechercher, Bibliothèque ; le profil s'ajoute à droite. */
private fun tabEntries(t: ShellText): List<RailEntry> = listOf(
    RailEntry("home", t.s.home, LsIcons.Home),
    RailEntry("search", t.s.search, LsIcons.Search),
    RailEntry("ensemble", SocialStrings.current.ensemble, LsIcons.Users),
    RailEntry("library", t.library, LsIcons.List),
)

/** État de la coque lu seulement dans les gestionnaires (Retour) : aucune recomposition quand il change. */
private class BackState {
    var railHasFocus = false
    var downSeen = false
    var armed: TimeMark? = null
    var rootW = 0f
    var rootH = 0f
}

/**
 * Coque de l'app, profil ouvert : pile de pages avec état sauvegardé (`SaveableStateHolder`), fondu de 280 ms entre deux
 * pages (transition de vue du web), rail sur TV et écran large, barre du haut et onglets sur téléphone, Retour / Échap :
 * page précédente, puis le rail, puis double appui pour quitter depuis l'accueil (comme la télécommande LG du web).
 *
 * @param onExit ferme l'app (Android) ; null sur bureau (Échap ne quitte pas la fenêtre).
 * @param systemBack branche le Retour du système (Android : `BackHandler`) sur la même logique.
 */
@Composable
fun MainShell(
    account: Account,
    profile: Profile,
    onExit: (() -> Unit)?,
    systemBack: @Composable (onBack: () -> Unit) -> Unit,
    initialRoute: Route = Route.Home,
) {
    RecompositionProbe(PerfZones.SHELL)
    val t = ShellText.current
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val holder = rememberSaveableStateHolder()
    val originTracker = remember { CardOriginTracker() }
    val nav = remember {
        StackNavigator(onRemoved = { holder.removeState(it) }, consumeOrigin = { originTracker.consume() }).apply {
            if (initialRoute.isTopLevel) navigateTop(initialRoute) else go(initialRoute)
        }
    }
    val cache = remember { CatalogCache() }
    val toast = rememberToastState()
    val back = remember { BackState() }
    val railFocus = remember { FocusRequester() }
    var menuOpen by remember { mutableStateOf(false) }
    val color = profileColor(profile)
    val streamingOn by graph.streaming.enabled.collectAsState()
    LaunchedEffect(profile.id) { runCatching { graph.streaming.refresh() } }

    fun handleBack(): Boolean {
        if (menuOpen) {
            menuOpen = false
            return true
        }
        if (nav.back()) return true
        if (nav.current != Route.Home) {
            nav.navigateTop(Route.Home)
            return true
        }
        if (metrics.hasRail && !back.railHasFocus && railFocus.tryFocus()) return true
        val exit = onExit ?: return false
        val armed = back.armed
        if (armed != null && armed.elapsedNow().inWholeMilliseconds < EXIT_WINDOW_MS) {
            back.armed = null
            exit()
        } else {
            back.armed = TimeSource.Monotonic.markNow()
            toast.show(t.pressAgainToExit, durationMs = EXIT_WINDOW_MS)
        }
        return true
    }

    val navigateTop: (Route) -> Unit = { route ->
        val before = nav.top
        nav.navigateTop(route)
        // Même page : elle ne se recompose pas, on rend la main à son contenu (le rail se referme).
        if (nav.top == before && back.railHasFocus) focusManager.moveFocus(FocusDirection.Right)
    }

    systemBack { handleBack() }

    val actions = remember { ShellActions(openProfileMenu = { menuOpen = true }) }
    val miniPlayer = remember { MiniPlayerState(MiniCorner.fromCode(graph.settings.get(MiniPlayerLogic.CORNER_KEY))) { graph.settings.set(MiniPlayerLogic.CORNER_KEY, it.code) } }
    CompositionLocalProvider(
        LocalNavigator provides nav,
        LocalCatalogCache provides cache,
        LocalShellActions provides actions,
        LocalCardOriginTracker provides originTracker,
        LocalMiniPlayer provides miniPlayer,
    ) {
        val top = nav.top
        val route = top.route
        val phoneChrome = !metrics.hasRail && route.isTopLevel && route != Route.Settings
        val insets = PageInsets(bottom = if (phoneChrome) metrics.tabBarHeight else 0.dp)
        val pages = remember(holder) {
            movableContentOf { entry: StackEntry, pageInsets: PageInsets ->
                AnimatedContent(
                    targetState = entry,
                    contentKey = { it.key },
                    transitionSpec = {
                        val enteringDetail = targetState.route is Route.Detail
                        val exitingDetail = initialState.route is Route.Detail
                        val origin = if (enteringDetail) targetState.origin else initialState.origin
                        pageContentTransform(enteringDetail, exitingDetail, origin, back.rootW, back.rootH, perf.reducedMotion)
                    },
                    label = "page",
                ) { e ->
                    holder.SaveableStateProvider(e.key) {
                        CompositionLocalProvider(LocalPageInsets provides pageInsets) {
                            // Filet : si la page n'a rien pris au bout de l'animation (fiche sans élément focalisable,
                            // carte disparue…), elle prend le focus elle-même pour que Retour et les flèches arrivent.
                            val pageFocus = remember { FocusRequester() }
                            var pageHasFocus by remember { mutableStateOf(false) }
                            var pageDirectFocus by remember { mutableStateOf(false) }
                            Box(
                                Modifier.fillMaxSize()
                                    .focusRequester(pageFocus)
                                    .onFocusChanged {
                                        pageHasFocus = it.hasFocus
                                        pageDirectFocus = it.isFocused
                                    }
                                    .onKeyEvent { e ->
                                        if (pageDirectFocus && e.type == KeyEventType.KeyDown && e.dpad() != null) {
                                            focusManager.moveFocus(FocusDirection.Enter)
                                        } else false
                                    }
                                    .focusTarget(),
                            ) { Page(e.route) }
                            LaunchedEffect(Unit) {
                                delay(LsDurations.MED + 400L)
                                if (!pageHasFocus && !back.railHasFocus && !menuOpen) runCatching { pageFocus.requestFocus() }
                            }
                        }
                    }
                }
            }
        }
        Box(
            Modifier.fillMaxSize()
                .onGloballyPositioned { back.rootW = it.size.width.toFloat(); back.rootH = it.size.height.toFloat() }
                .onKeyEvent { e ->
                // Retour non consommé par la page (dialogue, rail, champ…) : à l'appui on note, au relâché on agit.
                if (!e.isBackOrBackspace()) return@onKeyEvent false
                when (e.type) {
                    KeyEventType.KeyDown -> back.downSeen = true
                    KeyEventType.KeyUp -> if (back.downSeen) {
                        back.downSeen = false
                        return@onKeyEvent handleBack()
                    }
                }
                true
            },
        ) {
            if (metrics.hasRail && route !is Route.Player && route !is Route.LiveTv) {
                RailScaffold(
                    rail = {
                        Box(Modifier.onFocusChanged { back.railHasFocus = it.hasFocus }) {
                            Rail(
                                entries = railEntries(t, streamingOn && !profile.kid, tv = !profile.kid),
                                current = nav.section.railId,
                                onSelect = { id -> routeForRailId(id)?.let(navigateTop) },
                                profileName = profile.name,
                                profileColor = color,
                                onProfile = { menuOpen = true },
                                profileSub = t.profileAndAccount,
                                profileAvatarUrl = profile.avatarUrl ?: profile.avatar,
                                onBack = { handleBack() },
                                currentFocus = railFocus,
                            )
                        }
                    },
                ) { pages(top, insets) }
            } else {
                pages(top, insets)
            }
            if (phoneChrome) {
                val avatarRef = profile.avatarUrl ?: profile.avatar
                if (route != Route.Search) {
                    MobileTopBar(nav.section, navigateTop, profile.name, color, { menuOpen = true }, Modifier.align(Alignment.TopCenter), profileAvatarUrl = avatarRef)
                }
                LsTabBar(
                    tabEntries(t),
                    current = nav.section.railId,
                    onSelect = { id -> if (id == "profile") menuOpen = true else routeForRailId(id)?.let(navigateTop) },
                    modifier = Modifier.align(Alignment.BottomCenter),
                    profileName = profile.name,
                    profileColor = color,
                    profileLabel = t.s.profile,
                    profileAvatarUrl = avatarRef,
                )
            }
            LsToastHost(toast, Modifier.align(Alignment.BottomCenter).padding(bottom = insets.bottom))
            if (route !is Route.Player) MiniPlayerHost(miniPlayer, onExpand = { nav.go(Route.Player(it)) })
            ProfileMenu(
                visible = menuOpen,
                profile = profile,
                canSwitch = !account.locked && account.profiles.size > 1,
                onDismiss = { menuOpen = false },
                onSwitch = { menuOpen = false; scope.launch { runCatching { graph.auth.leaveProfile() } } },
                onOpen = { r -> menuOpen = false; if (r.isTopLevel) nav.navigateTop(r) else nav.go(r) },
                onSignOut = { menuOpen = false; scope.launch { runCatching { graph.auth.signOut() } } },
            )
        }
    }
}

/** Écran d'une route. */
@Composable
private fun Page(route: Route) {
    when (route) {
        Route.Home -> HomeScreen()
        Route.Movies -> BrowseScreen(MediaType.Movie)
        Route.Series -> BrowseScreen(MediaType.Series)
        Route.Documentaires -> DocumentairesScreen()
        Route.Search -> SearchScreen()
        Route.MyList -> LibraryScreen(app.laststream.ui.nav.LibraryTab.Library)
        is Route.Library -> LibraryScreen(route.tab)
        Route.Settings -> SettingsScreen()
        Route.Sources -> SourcesScreen()
        Route.Downloads -> DownloadsScreen()
        // Titre d'extension sans TMDB (carte d'une rangée d'addon) : fiche de l'extension (addonFiche.ts).
        is Route.Detail -> AddonRefs.decode(route.id)?.let { AddonFicheScreen(it) } ?: DetailScreen(route.type, route.id)
        is Route.Player -> PlayerScreen(route.request)
        Route.Tv -> TvScreen()
        Route.Streaming -> StreamingScreen()
        is Route.LiveTv -> LivePlayerScreen(route.channel, route.list)
        Route.Ensemble -> EnsembleScreen()
        Route.Friends -> FriendsWallScreen()
        Route.FriendsWall -> FriendsWallScreen()
        is Route.Forum -> ForumScreen(route.topicId)
        is Route.FriendProfile -> FriendProfileScreen(route.pid)
        is Route.Conversation -> ConversationScreen(route.conv, route.title)
        is Route.Party -> PartyScreen(route.roomId)
        else -> DiscoveryPage(route)
    }
}

/** Menu du profil (rail, onglet Profil, avatar de la barre du haut) : changer de profil, réglages, déconnexion. */
@Composable
private fun ProfileMenu(
    visible: Boolean,
    profile: Profile,
    canSwitch: Boolean,
    onDismiss: () -> Unit,
    onSwitch: () -> Unit,
    onOpen: (Route) -> Unit,
    onSignOut: () -> Unit,
) {
    val t = ShellText.current
    LsDialog(visible, onDismiss, title = profile.name, maxWidth = 420.dp) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (canSwitch) LsButton(t.s.switchProfile, onSwitch, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Switch)
            if (!profile.kid) ProfileMenuDiscovery(onDismiss)
            LsButton(SourcesText.current.title, { onOpen(Route.Sources) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Layers)
            LsButton(SourcesText.current.downloads, { onOpen(Route.Downloads) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Download)
            LsButton(t.s.settings, { onOpen(Route.Settings) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Gear)
            LsButton(t.s.signOut, onSignOut, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Logout)
        }
    }
}
