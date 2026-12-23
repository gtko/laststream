package app.laststream.ui.screens.downloads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadFormat
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.Downloads
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SpaceLevel
import app.laststream.core.model.StorageSpace
import app.laststream.core.repo.DownloadsRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceHandoff
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlin.time.TimeSource

/** Actions de la page, partagées par la bannière et les lignes. */
internal class DownloadActions(private val repo: DownloadsRepository, private val scope: CoroutineScope, private val play: (PlayRequest) -> Unit) {
    fun apply(id: String, action: DownloadAction) {
        scope.launch { repo.apply(id, action) }
    }

    fun play(item: DownloadItem) {
        val req = PlayRequest(item.title, item.season, item.episode)
        repo.offlineSource(req)?.let { SourceHandoff.put(req, listOf(it), it.id) }
        play(req)
    }
}

/**
 * Téléchargements façon Steam (ui/downloads.ts, downloads-page.css) : bannière du téléchargement en cours (fond du
 * titre, avancement, débit, temps restant, taille, emplacement, pause / reprise / annulation), file d'attente
 * réordonnable, terminés à lire hors ligne, espace occupé et libre.
 */
@Composable
fun DownloadsScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val repo = graph.downloads
    val items by repo.items.collectAsState()
    val scope = rememberCoroutineScope()
    val actions = remember(repo) { DownloadActions(repo, scope) { nav.go(Route.Player(it)) } }
    val space by produceState(StorageSpace(0), items.size, items.count { it.state == DownloadState.Done }) { value = runCatching { repo.space() }.getOrDefault(StorageSpace(0)) }
    val speed = rememberSpeed(items)
    val metrics = Ls.metrics
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                .padding(start = metrics.gutter, end = metrics.gutter, top = if (metrics.isMobile) 12.dp else 96.dp, bottom = 120.dp),
        ) {
            DownloadsBody(items, space, speed, actions)
        }
        if (!metrics.isTv && !metrics.isMobile) LsRoundButton(LsIcons.Back, { nav.back() }, app.laststream.core.i18n.Strings.current.back, Modifier.padding(start = metrics.gutter, top = 22.dp))
    }
}

/** En-tête, bannière du téléchargement en cours, file, terminés, espace. */
@Composable
private fun DownloadsBody(items: List<DownloadItem>, space: StorageSpace, speed: Long, actions: DownloadActions) {
    Column(Modifier.widthIn(max = 1320.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) {
        DownloadsHeader()
        val hero = DownloadsLogic.heroOf(items)
        if (items.isEmpty()) EmptyDownloads()
        if (hero != null) DownloadHero(hero, speed, actions)
        val queue = Downloads.queue(items).filter { it.id != hero?.id }
        if (queue.isNotEmpty()) DownloadSection(SourcesText.current.queue, queue, actions, queued = true)
        val done = Downloads.finished(items)
        if (done.isNotEmpty()) DownloadSection(SourcesText.current.history, done, actions, queued = false)
        SpaceFooter(space)
    }
}

/** Débit du téléchargement en cours, relevé à chaque avancée. */
@Composable
private fun rememberSpeed(items: List<DownloadItem>): Long {
    val running = items.firstOrNull { it.state == DownloadState.Running }
    val meter = remember { SpeedMeter() }
    val clock = remember { TimeSource.Monotonic.markNow() }
    var speed by remember { mutableLongStateOf(0L) }
    LaunchedEffect(running?.id) { meter.reset(); speed = 0 }
    LaunchedEffect(running?.id, running?.bytesDone) {
        if (running == null) return@LaunchedEffect
        meter.add(clock.elapsedNow().inWholeMilliseconds, running.bytesDone)
        speed = meter.bytesPerSec()
    }
    return if (running == null) 0 else speed
}

@Composable
private fun DownloadsHeader() {
    val t = SourcesText.current
    val metrics = Ls.metrics
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (metrics.isMobile) {
            val nav = LocalNavigator.current
            LsRoundButton(LsIcons.Back, { nav.back() }, app.laststream.core.i18n.Strings.current.back)
        }
        LsText(t.downloads, style = Ls.type.pageTitle.copy(fontSize = if (metrics.isMobile) 30.sp else 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.03).em))
    }
}

@Composable
private fun EmptyDownloads() {
    val t = SourcesText.current
    val colors = Ls.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.surface).border(1.dp, colors.line, RoundedCornerShape(18.dp)).padding(36.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Download, tint = colors.dim, size = 40.dp)
        LsText(t.noDownloads, style = Ls.type.cardTitle.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold))
        LsText(t.noDownloadsHint, style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = colors.muted)
    }
}

/** Espace (`.dl-space-f`) : jauge, utilisé, libre, emplacement. */
@Composable
private fun SpaceFooter(space: StorageSpace) {
    val t = SourcesText.current
    val colors = Ls.colors
    val french = !t.en
    val (pct, level) = DownloadFormat.gauge(space)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (pct > 0) LsProgressBar(pct / 100f, Modifier.fillMaxWidth(), height = 6.dp, rounded = true, track = colors.line2)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            LsText(t.used(DownloadFormat.bytes(space.used, french)), style = Ls.type.meta.copy(fontSize = 13.sp), color = if (level == SpaceLevel.Ok) colors.muted else colors.warning)
            space.available?.let { LsText(t.free(DownloadFormat.bytes(it, french)), style = Ls.type.meta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = colors.text) }
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LsIcon(LsIcons.Layers, tint = colors.dim, size = 16.dp)
                LsText(whereLabel(t), style = Ls.type.meta.copy(fontSize = 13.sp), color = colors.muted, maxLines = 1)
            }
        }
    }
}

@Composable
internal fun whereLabel(t: SourcesText): String = if (Ls.metrics.isTv || Ls.metrics.isMobile) t.whereAndroid else t.whereDesktop

/** Poster d'une ligne. */
@Composable
internal fun DownloadPoster(item: DownloadItem, small: Boolean) {
    val w = if (small) 44.dp else 56.dp
    app.laststream.ui.design.LsImage(item.title.posterUrl, null, Modifier.size(w, w * 1.5f).clip(RoundedCornerShape(8.dp)))
}
