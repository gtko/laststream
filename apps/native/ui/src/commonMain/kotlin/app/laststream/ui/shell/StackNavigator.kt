package app.laststream.ui.shell

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateListOf
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route

/** Une page de la pile : sa route et une clé unique (état sauvegardé de la page, voir `SaveableStateHolder`). */
@Immutable
data class StackEntry(val route: Route, val key: Int)

/**
 * Pile de pages de l'app. La première entrée est toujours l'accueil ; les pages du menu (rail, onglets) se posent juste
 * au-dessus ([navigateTop]) ; une fiche, le lecteur, une recherche s'empilent ([go]). [onRemoved] reçoit les clés des
 * pages retirées, pour oublier leur état sauvegardé.
 */
@Stable
class StackNavigator(private val onRemoved: (Int) -> Unit = {}) : Navigator {
    private var nextKey = 1
    val entries = mutableStateListOf(StackEntry(Route.Home, 0))

    val top: StackEntry get() = entries.last()
    override val current: Route get() = entries.last().route

    /** Page du menu à mettre en avant dans le rail ou les onglets : la dernière page de premier niveau de la pile. */
    val section: Route get() = entries.lastOrNull { it.route.isTopLevel }?.route ?: Route.Home

    override fun go(route: Route) {
        if (route == current) return
        entries += StackEntry(route, nextKey++)
    }

    override fun replace(route: Route) {
        if (entries.size == 1) {
            if (route == Route.Home) return
            entries += StackEntry(route, nextKey++)
            return
        }
        val old = entries.removeAt(entries.lastIndex)
        onRemoved(old.key)
        entries += StackEntry(route, nextKey++)
    }

    override fun back(): Boolean {
        if (entries.size <= 1) return false
        onRemoved(entries.removeAt(entries.lastIndex).key)
        return true
    }

    /** Page du menu : la pile repart de l'accueil, la page choisie au-dessus (déjà ouverte : on y revient, état gardé). */
    fun navigateTop(route: Route) {
        val keep = when {
            route == Route.Home -> 1
            entries.size >= 2 && entries[1].route == route -> 2
            else -> 1
        }
        while (entries.size > keep) onRemoved(entries.removeAt(entries.lastIndex).key)
        if (route != Route.Home && entries.size == 1) entries += StackEntry(route, nextKey++)
    }
}

/** Pages du menu principal (rail, onglets, barre du haut du téléphone). */
val Route.isTopLevel: Boolean
    get() = this == Route.Home || this == Route.Movies || this == Route.Series || this == Route.Search || this == Route.MyList || this == Route.Settings ||
        this == Route.Pick() || this == Route.Scenes()
        this == Route.Tv || this == Route.Streaming
        this == Route.Ensemble || this == Route.Friends
    get() = this == Route.Home || this == Route.Movies || this == Route.Series || this == Route.Search || this == Route.MyList || this == Route.Settings || this == Route.Downloads

/** Identifiant du rail (`RailEntries`) ou des onglets pour une page. */
val Route.railId: String
    get() = when (this) {
        Route.Home -> "home"
        Route.Movies -> "films"
        Route.Series -> "series"
        Route.Search -> "search"
        Route.MyList -> "library"
        Route.Settings -> "settings"
        Route.Pick() -> "tonight"
        Route.Scenes() -> "scenes"
        Route.Tv -> "tv"
        Route.Streaming -> "streaming"
        Route.Ensemble -> "ensemble"
        Route.Friends -> "friends"
        Route.Downloads -> "downloads"
        else -> "home"
    }

/** Page d'un identifiant du rail ou des onglets, null pour une entrée sans page (profil). */
fun routeForRailId(id: String): Route? = when (id) {
    "home" -> Route.Home
    "films" -> Route.Movies
    "series" -> Route.Series
    "search" -> Route.Search
    "library" -> Route.MyList
    "settings" -> Route.Settings
    "tonight" -> Route.Pick()
    "scenes" -> Route.Scenes()
    "tv" -> Route.Tv
    "streaming" -> Route.Streaming
    "ensemble" -> Route.Ensemble
    "friends" -> Route.Friends
    "downloads" -> Route.Downloads
    else -> null
}
