package app.laststream.ui.nav

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph

// Contrat de navigation partagé par tous les écrans. La pile et l'hôte sont dans le package shell.

sealed interface Route {
    data object Home : Route
    data object Movies : Route
    data object Series : Route
    data object Search : Route
    data object MyList : Route
    data object Settings : Route
    data class Detail(val type: MediaType, val id: String) : Route
    data class Player(val request: PlayRequest) : Route
    /** Social (ensemble.ts, friendsPage.ts, socialProfile.ts, socialConvThread.ts, party/) : pages du lot social. */
    data object Ensemble : Route
    data object Friends : Route
    data class FriendProfile(val pid: String) : Route
    data class Conversation(val conv: String, val title: String) : Route
    data class Party(val roomId: String) : Route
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
