package app.laststream.ui.shell

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Profile
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.RailEntry
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.settings.FeaturesRouteScreen
import app.laststream.ui.screens.settings.FeedbackRouteScreen
import app.laststream.ui.screens.discover.CollectionsScreen
import app.laststream.ui.screens.discover.DiscoverScreen
import app.laststream.ui.screens.discover.FolderScreen
import app.laststream.ui.screens.discover.PersonScreen
import app.laststream.ui.screens.discover.ServiceScreen
import app.laststream.ui.screens.discover.ServicesScreen
import app.laststream.ui.screens.insights.CalendarScreen
import app.laststream.ui.screens.insights.RetroScreen
import app.laststream.ui.screens.insights.StatsScreen
import app.laststream.ui.screens.insights.TasteScreen
import app.laststream.ui.screens.scenes.ScenesScreen
import app.laststream.ui.screens.tonight.DuelScreen
import app.laststream.ui.screens.tonight.PickScreen
import app.laststream.ui.screens.tonight.SwipeScreen
import app.laststream.ui.screens.words.WordsScreen
import app.laststream.ui.screens.detail.tx

/** Pages de découverte de la coque (« Ce soir ? », Scènes cultes, Découvrir, Collections, Statistiques, Calendrier…). */
@Composable
internal fun DiscoveryPage(route: Route) {
    if (!DiscoveryBrowsePage(route)) DiscoveryInsightsPage(route)
}

@Composable
private fun DiscoveryBrowsePage(route: Route): Boolean {
    when (route) {
        is Route.Pick -> PickPage(route.view)
        is Route.Scenes -> ScenesScreen(route.id)
        Route.Discover -> DiscoverScreen()
        is Route.Collections -> CollectionsScreen(route.category)
        is Route.Folder -> FolderScreen(route.id)
        is Route.Person -> PersonScreen(route.id)
        Route.Services -> ServicesScreen()
        is Route.Service -> ServiceScreen(route.slug)
        else -> return false
    }
    return true
}

@Composable
private fun PickPage(view: String) {
    when (view) {
        "swipe" -> SwipeScreen(group = false)
        "ensemble" -> SwipeScreen(group = true)
        "duel" -> DuelScreen()
        else -> PickScreen()
    }
}

@Composable
private fun DiscoveryInsightsPage(route: Route) {
    val nav = LocalNavigator.current
    when (route) {
        Route.Stats -> StatsScreen()
        is Route.Retro -> RetroScreen(route.year, route.month)
        Route.Taste -> TasteScreen()
        Route.Calendar -> CalendarScreen()
        Route.Words -> WordsScreen()
        Route.Features -> FeaturesRouteScreen { nav.back() }
        Route.Feedback -> FeedbackRouteScreen { nav.back() }
        else -> Unit
    }
}

/** Entrées du sous-menu profil dans le rail latéral (`tvRailProfile.ts`). */
internal fun railProfileEntries(
    switchLabel: String,
    statsLabel: String,
    signOutLabel: String,
    canSwitch: Boolean,
    isKid: Boolean,
    isOwner: Boolean,
): List<RailEntry> {
    val en = Strings.current.back == "Back"
    val features = if (en) "Features and badges" else "Fonctions et badges"
    val feedback = if (en) "Send feedback" else "Envoyer un feedback"
    return listOfNotNull(
        RailEntry("profile:switch", switchLabel, LsIcons.Switch).takeIf { canSwitch },
        RailEntry("profile:stats", statsLabel, LsIcons.Stats),
        RailEntry("profile:features", features, LsIcons.Star).takeIf { !isKid },
        RailEntry("profile:admin", "Administration", LsIcons.Shield).takeIf { isOwner },
        RailEntry("profile:feedback", feedback, LsIcons.Feedback).takeIf { !isKid },
        RailEntry("profile:signout", signOutLabel, LsIcons.Logout),
    )
}

internal fun openRailProfileAction(
    id: String,
    onSwitch: () -> Unit,
    onGo: (Route) -> Unit,
    onAdmin: () -> Unit,
    onSignOut: () -> Unit,
    onTopRoute: (String) -> Unit,
) {
    when (id) {
        "profile:switch" -> onSwitch()
        "profile:stats" -> onGo(Route.Stats)
        "profile:features" -> onGo(Route.Features)
        "profile:admin" -> onAdmin()
        "profile:feedback" -> onGo(Route.Feedback)
        "profile:signout" -> onSignOut()
        else -> onTopRoute(id)
    }
}

/** Menu du profil sur mobile (dialogue) : changer de profil, découverte, sources, téléchargements, réglages, déconnexion. */
@Composable
internal fun ProfileMenu(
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

/** Entrées du menu du profil ajoutées par la découverte (web : tvRailProfile.ts) : Statistiques, et Calendrier pour la TV. */
@Composable
internal fun ProfileMenuDiscovery(onDismiss: () -> Unit) {
    val nav = LocalNavigator.current
    val i = InsightsText.current
    LsButton(DiscoveryText.current.stats, { onDismiss(); nav.go(Route.Stats) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Stats)
    LsButton(tx("Fonctions et badges", "Features and badges"), { onDismiss(); nav.go(Route.Features) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Star)
    LsButton(i.calendarTitle, { onDismiss(); nav.go(Route.Calendar) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Calendar)
    LsButton(tx("Mes mots", "My words"), { onDismiss(); nav.go(Route.Words) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.List)
    LsButton(tx("Envoyer un feedback", "Send feedback"), { onDismiss(); nav.go(Route.Feedback) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Feedback)
}
