package app.laststream.ui.screens.sources

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayAction
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.SourceMode
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.ui.nav.LocalAppGraph

/**
 * Sources lisibles pour une demande, dans l'ordre : le téléchargement terminé (hors ligne), puis la médiathèque et les
 * extensions réunies selon la liste unifiée. Sans extension (mode `Owned` ou `None`), le serveur n'est pas interrogé.
 */
suspend fun playableSources(graph: AppGraph, request: PlayRequest): List<StreamSource> {
    val offline = graph.downloads.offlineSource(request)
    val owned = runCatching { graph.sourceList.ownedStreams(request) }.getOrDefault(emptyList())
    val online = if (graph.sourceList.mode.value == SourceMode.Open) graph.sources.streams(request) else emptyList()
    return listOfNotNull(offline) + PlaybackPolicy.combine(owned, online).filter { it.url != offline?.url }
}

/**
 * Bouton « Lecture » selon les sources (presence.ts) : lecture, bande-annonce à la place quand rien ne peut lire le titre,
 * ou indisponible.
 */
class PlayGate(private val action: PlayAction, private val trailerKey: String?, private val uri: UriHandler, private val onTrailer: (() -> Unit)? = null) {
    fun label(default: String): String = when (action) {
        PlayAction.Play -> default
        PlayAction.Trailer -> Strings.current.trailer
        PlayAction.Unavailable -> SourcesText.current.notOwned
    }

    fun run(play: () -> Unit) {
        when (action) {
            PlayAction.Play -> play()
            PlayAction.Trailer -> onTrailer?.invoke() ?: trailerKey?.let { runCatching { uri.openUri("https://www.youtube.com/watch?v=$it") } }
            PlayAction.Unavailable -> Unit
        }
    }
}

@Composable
fun rememberPlayGate(title: TitleSummary, trailerKey: String?, onTrailer: (() -> Unit)? = null): PlayGate {
    val repo = LocalAppGraph.current.sourceList
    val mode by repo.mode.collectAsState()
    val owned by repo.owned.collectAsState()
    val offline = LocalAppGraph.current.downloads.offlineSource(PlayRequest(title)) != null
    val action = if (offline) PlayAction.Play else PlaybackPolicy.playAction(mode, PlaybackPolicy.owns(owned, title), trailerKey != null)
    return PlayGate(action, trailerKey, LocalUriHandler.current, onTrailer)
}
