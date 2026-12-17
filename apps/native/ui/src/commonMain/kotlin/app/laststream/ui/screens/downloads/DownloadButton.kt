package app.laststream.ui.screens.downloads

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadFormat
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.Downloads
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceChoice
import app.laststream.ui.screens.player.SourceHandoff
import app.laststream.ui.screens.sources.playableSources
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Met en file la meilleure source en ligne de [request] ; échec si aucune source ne peut être téléchargée. */
suspend fun enqueueBest(graph: AppGraph, request: PlayRequest): Result<Unit> {
    val online = runCatching { playableSources(graph, request) }.getOrDefault(emptyList())
        .filter { DownloadsLogic.isDownloadableUrl(it.url) }
    val best = SourceChoice.best(online) ?: return Result.failure(IllegalStateException("no_source"))
    return graph.downloads.enqueue(request, best)
}

/**
 * Bouton de téléchargement de la fiche (ui/downloadBtn.ts) : rond de 56 dp, cercle d'avancement pendant le transfert.
 * Pas encore téléchargé : met en file ; en cours, en pause ou en échec : ouvre Téléchargements (ou reprend) ;
 * téléchargé : lit hors ligne.
 */
@Composable
fun DownloadButton(request: PlayRequest) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val items by graph.downloads.items.collectAsState()
    val id = Downloads.idOf(request.title, request.season, request.episode)
    val item = items.firstOrNull { it.id == id }
    val state = DownloadsLogic.buttonState(item)
    val scope = rememberCoroutineScope()
    var noSource by remember { mutableStateOf(false) }
    var resolving by remember { mutableStateOf(false) }
    LaunchedEffect(noSource) { if (noSource) { delay(3000); noSource = false } }
    val onClick: () -> Unit = {
        handleDownloadClick(state, id, request, graph, nav, scope, resolving, { resolving = it }, { noSource = true })
    }
    val (icon, label) = buttonAppearance(state, item, noSource, SourcesText.current)
    val showRing = resolving || state == DownloadButtonState.Running || state == DownloadButtonState.Queued || state == DownloadButtonState.Paused
    Box(Modifier.size(56.dp), contentAlignment = Alignment.Center) {
        LsRoundButton(icon, onClick, label, size = 56.dp, selected = state == DownloadButtonState.Done)
        if (showRing) ProgressRing(if (resolving) 0.15f else DownloadsLogic.ringFraction(item))
    }
}

@Suppress("LongParameterList")
private fun handleDownloadClick(
    state: DownloadButtonState,
    id: String,
    request: PlayRequest,
    graph: AppGraph,
    nav: Navigator,
    scope: CoroutineScope,
    resolving: Boolean,
    setResolving: (Boolean) -> Unit,
    onNoSource: () -> Unit,
) {
    when (state) {
        DownloadButtonState.Idle -> if (!resolving) {
            setResolving(true)
            scope.launch {
                try {
                    enqueueBest(graph, request).onFailure { onNoSource() }
                } finally {
                    setResolving(false)
                }
            }
        }
        DownloadButtonState.Done -> {
            graph.downloads.offlineSource(request)?.let { SourceHandoff.put(request, listOf(it), it.id) }
            nav.go(Route.Player(request))
        }
        DownloadButtonState.Paused, DownloadButtonState.Failed -> scope.launch { graph.downloads.apply(id, DownloadAction.Resume) }
        else -> nav.go(Route.Downloads)
    }
}

private fun buttonAppearance(state: DownloadButtonState, item: DownloadItem?, noSource: Boolean, t: SourcesText): Pair<ImageVector, String> = when {
    noSource -> LsIcons.Close to t.noSourceToDownload
    state == DownloadButtonState.Idle -> LsIcons.Download to t.download
    state == DownloadButtonState.Done -> LsIcons.Check to t.playOffline
    state == DownloadButtonState.Paused || state == DownloadButtonState.Failed -> LsIcons.Play to t.resumeAction
    else -> LsIcons.Download to t.runningPercent(item?.let { DownloadFormat.percent(it) })
}

@Composable
private fun ProgressRing(fraction: Float) {
    val accent = Ls.colors.accent
    val track = Ls.colors.ink.copy(alpha = 0.16f)
    Canvas(Modifier.size(56.dp)) {
        val w = 3.dp.toPx()
        val inset = w / 2
        val arc = Size(size.width - w, size.height - w)
        drawArc(track, 0f, 360f, false, Offset(inset, inset), arc, style = Stroke(w))
        drawArc(accent, -90f, 360f * fraction, false, Offset(inset, inset), arc, style = Stroke(w))
    }
}
