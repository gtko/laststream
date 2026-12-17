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
    data object Documentaires : Route
    data object Search : Route
    /** Ancienne « Ma liste » : ouvre l'onglet « Ma bibliothèque » de [Library], gardée pour compatibilité. */
    data object MyList : Route
    /** Bibliothèque du profil (rail « library ») ; [tab] choisit l'onglet ouvert. */
    data class Library(val tab: LibraryTab = LibraryTab.WatchLater) : Route
    data object Settings : Route
    data object Sources : Route
    data object Downloads : Route
    data class Detail(val type: MediaType, val id: String) : Route
    data class Player(val request: PlayRequest) : Route

    // Découverte (web : #/choisir, #/scenes, #/discover, #/collections, #/person, #/services, #/stats, #/retro, #/gout, #/calendar)
    /** « Ce soir ? » : [view] vide (proposition et réglages), `swipe`, `ensemble` ou `duel`. */
    data class Pick(val view: String = "") : Route
    data class Scenes(val id: String? = null) : Route
    data object Discover : Route
    data class Collections(val category: String? = null) : Route
    data class Folder(val id: String) : Route
    data class Person(val id: String) : Route
    data object Services : Route
    data class Service(val slug: String) : Route
    data object Stats : Route
    /** Rétrospective de l'année [year] (0 : l'année proposée), ou récap du mois [month] (1..12). */
    data class Retro(val year: Int = 0, val month: Int = 0) : Route
    data object Taste : Route
    data object Calendar : Route
    /** Espace TV : chaînes gratuites, guide, soirée, replay (`#/tele`). */
    data object Tv : Route
    /** Espace Streaming : chaînes YouTube et Twitch suivies (`#/streaming`, flag « youtube-twitch »). */
    data object Streaming : Route
    /** Direct plein écran d'une chaîne ; [list] : chaînes du zapping. */
    data class LiveTv(val channel: TvChannel, val list: List<TvChannel> = listOf(channel)) : Route
    /** Social (ensemble.ts, friendsPage.ts, socialProfile.ts, socialConvThread.ts, party/) : pages du lot social. */
    data object Ensemble : Route
    data object Friends : Route
    data object FriendsWall : Route
    data class Forum(val topicId: String? = null) : Route
    data class FriendProfile(val pid: String) : Route
    data class Conversation(val conv: String, val title: String) : Route
    data class Party(val roomId: String) : Route
    /** Carnet « Mes mots » (karaoké & révisions espacées, `#/mots`). */
    data object Words : Route
    /** Tableau des fonctionnalités et badges (`#/fonctions`). */
    data object Features : Route
    /** Envoi de feedback utilisateur (`tvRailProfile.ts`). */
    data object Feedback : Route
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
