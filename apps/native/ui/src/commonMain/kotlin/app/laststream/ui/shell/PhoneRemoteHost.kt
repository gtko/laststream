package app.laststream.ui.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.MediaType
import app.laststream.core.model.PairedPhone
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneKey
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.RemotePage
import app.laststream.core.model.RemotePlayerState
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.LsToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow

/** Frappe une touche dans la fenêtre, comme une vraie télécommande : fourni par l'activité Android ou la fenêtre du bureau. */
fun interface KeyPresser {
    fun press(key: PhoneKey)
}

val LocalKeyPresser = staticCompositionLocalOf<KeyPresser?> { null }

/** Lecteur ouvert, vu du téléphone. */
internal interface RemotePlayer {
    fun snapshot(): RemotePlayerState
    fun run(command: PhoneCommand.Playback)
}

/** Ce que les pages ouvertes offrent au téléphone : le lecteur, et le champ de la Recherche. */
@Stable
internal class RemoteTargets {
    var player: RemotePlayer? = null

    /** Texte cherché depuis le téléphone, repris par la page Recherche dès qu'elle est affichée. */
    val search = MutableStateFlow<String?>(null)
}

internal val LocalRemoteTargets = staticCompositionLocalOf { RemoteTargets() }

/** Joue les commandes des téléphones appairés et leur renvoie l'état de l'écran, une fois par seconde au plus. */
@Composable
internal fun PhoneRemoteHost(nav: StackNavigator, targets: RemoteTargets, toast: LsToastState) {
    val graph = LocalAppGraph.current
    val remote = graph.phoneRemote
    val keys = LocalKeyPresser.current
    val state by remote.state.collectAsState()
    LaunchedEffect(remote) { remote.resume() }
    LaunchedEffect(remote, keys, nav) {
        remote.commands.collect { command ->
            runPhoneCommand(command, nav, targets, graph, keys)
            // Le téléphone voit vite l'effet de sa commande.
            delay(ECHO_MS)
            remote.publish(screenState(nav.current, targets))
        }
    }
    LaunchedEffect(remote, state.anyOnline) {
        while (state.anyOnline) {
            remote.publish(screenState(nav.current, targets))
            delay(PUBLISH_MS)
        }
    }
    // Qui pilote l'écran se voit : un téléphone qui arrive est annoncé.
    LaunchedEffect(remote) {
        var before = emptySet<String>()
        remote.state.collect { s ->
            val online = s.phones.filter(PairedPhone::online)
            online.firstOrNull { it.id !in before }?.let { toast.show(tx("${it.name} pilote Laststream", "${it.name} controls Laststream")) }
            before = online.map { it.id }.toSet()
        }
    }
}

private const val ECHO_MS = 120L
private const val PUBLISH_MS = 1_000L

private fun screenState(route: Route, targets: RemoteTargets) = RemoteScreenState(
    page = when (route) {
        Route.Home -> RemotePage.Home
        Route.Search -> RemotePage.Search
        else -> RemotePage.Other
    },
    player = targets.player?.snapshot(),
)

internal suspend fun runPhoneCommand(command: PhoneCommand, nav: StackNavigator, targets: RemoteTargets, graph: AppGraph, keys: KeyPresser?) {
    when (command) {
        // Retour ne quitte jamais l'app depuis le téléphone.
        is PhoneCommand.Press -> if (command.key != PhoneKey.Back || nav.current != Route.Home) keys?.press(command.key)
        PhoneCommand.Home -> nav.navigateTop(Route.Home)
        is PhoneCommand.Search -> {
            targets.search.value = command.query
            nav.navigateTop(Route.Search)
        }
        is PhoneCommand.Open -> openFromPhone(command, nav, graph)
        is PhoneCommand.Playback -> targets.player?.run(command)
    }
}

/** Fiche demandée par le téléphone, sur la page d'où l'on vient ; un lecteur ouvert se ferme d'abord. */
private suspend fun openFromPhone(command: PhoneCommand.Open, nav: StackNavigator, graph: AppGraph) {
    if (nav.current is Route.Player) nav.back()
    val fiche = Route.Detail(command.type, command.id)
    if (nav.current != fiche) nav.go(fiche)
    if (!command.play) return
    val title = runCatching { graph.catalog.detail(command.type, command.id).summary }.getOrNull() ?: return
    if (nav.current == fiche) nav.go(Route.Player(phonePlayRequest(title, graph.library.continueWatching.value)))
}

/** Reprise si le titre est commencé, sinon le début (premier épisode d'une série). */
internal fun phonePlayRequest(title: TitleSummary, started: List<TitleSummary>): PlayRequest {
    val resume = started.firstOrNull { it.id == title.id && it.type == title.type }
    val series = title.type == MediaType.Series
    return PlayRequest(
        title,
        season = resume?.resumeSeason ?: if (series) 1 else null,
        episode = resume?.resumeEpisode ?: if (series) 1 else null,
        startSec = resume?.resumePositionSec ?: 0.0,
    )
}
