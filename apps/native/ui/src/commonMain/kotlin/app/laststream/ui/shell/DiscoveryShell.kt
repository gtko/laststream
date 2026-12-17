package app.laststream.ui.shell

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.InsightsText
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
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
    when (route) {
        is Route.Pick -> when (route.view) {
            "swipe" -> SwipeScreen(group = false)
            "ensemble" -> SwipeScreen(group = true)
            "duel" -> DuelScreen()
            else -> PickScreen()
        }
        is Route.Scenes -> ScenesScreen(route.id)
        Route.Discover -> DiscoverScreen()
        is Route.Collections -> CollectionsScreen(route.category)
        is Route.Folder -> FolderScreen(route.id)
        is Route.Person -> PersonScreen(route.id)
        Route.Services -> ServicesScreen()
        is Route.Service -> ServiceScreen(route.slug)
        Route.Stats -> StatsScreen()
        is Route.Retro -> RetroScreen(route.year, route.month)
        Route.Taste -> TasteScreen()
        Route.Calendar -> CalendarScreen()
        Route.Words -> WordsScreen()
        else -> Unit
    }
}

/** Entrées du menu du profil ajoutées par la découverte (web : tvRailProfile.ts) : Statistiques, et Calendrier pour la TV. */
@Composable
internal fun ProfileMenuDiscovery(onDismiss: () -> Unit) {
    val nav = LocalNavigator.current
    val i = InsightsText.current
    LsButton(DiscoveryText.current.stats, { onDismiss(); nav.go(Route.Stats) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Stats)
    LsButton(i.calendarTitle, { onDismiss(); nav.go(Route.Calendar) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Calendar)
    LsButton(tx("Mes mots", "My words"), { onDismiss(); nav.go(Route.Words) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.List)
}
