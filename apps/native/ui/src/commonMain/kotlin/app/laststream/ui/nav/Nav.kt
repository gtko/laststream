package app.laststream.ui.nav

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph
import app.laststream.ui.screens.library.LibraryTab

// Contrat de navigation partagé par tous les écrans. La pile et l'hôte sont dans le package shell.

sealed interface Route {
    data object Home : Route
    data object Movies : Route
    data object Series : Route
    data object Search : Route
    /** Ancienne « Ma liste » : le rail et les menus pointent désormais vers [Library], gardée pour compatibilité. */
    data object MyList : Route
    /** Bibliothèque du profil (rail « library ») ; [tab] choisit l'onglet ouvert. */
    data class Library(val tab: LibraryTab = LibraryTab.WatchLater) : Route
    /** Fiche d'une personne, identifiant TMDB. */
    data class Person(val id: Int) : Route
    data object Settings : Route
    data class Detail(val type: MediaType, val id: String) : Route
    data class Player(val request: PlayRequest) : Route
}

interface Navigator {
    val current: Route
    fun go(route: Route)
    /** Remplace la page courante (onglets du rail). */
    fun replace(route: Route)
    /** Revient en arrière ; false s'il n'y a plus rien (l'app peut alors se fermer). */
    fun back(): Boolean
}

val LocalNavigator = staticCompositionLocalOf<Navigator> { error("Navigator absent") }
val LocalAppGraph = staticCompositionLocalOf<AppGraph> { error("AppGraph absent") }
