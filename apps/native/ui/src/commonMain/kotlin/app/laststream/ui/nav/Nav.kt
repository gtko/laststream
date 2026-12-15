package app.laststream.ui.nav

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TvChannel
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
    /** Espace TV : chaînes gratuites, guide, soirée, replay (`#/tele`). */
    data object Tv : Route
    /** Espace Streaming : chaînes YouTube et Twitch suivies (`#/streaming`, flag « youtube-twitch »). */
    data object Streaming : Route
    /** Direct plein écran d'une chaîne ; [list] : chaînes du zapping. */
    data class LiveTv(val channel: TvChannel, val list: List<TvChannel> = listOf(channel)) : Route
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
