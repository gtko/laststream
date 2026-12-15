package app.laststream.ui.screens.downloads

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadFormat
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText

/** Bannière (`.dl-hero`) : fond du titre voilé, état, titre, puces, avancement, chiffres et boutons. */
@Composable
internal fun DownloadHero(item: DownloadItem, speed: Long, actions: DownloadActions) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(18.dp)
    Box(Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape)) {
        LsImage(item.title.backdropUrl, null, Modifier.matchParentSize())
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(listOf(colors.bg.copy(alpha = 0.96f), colors.bg.copy(alpha = 0.82f), colors.bg.copy(alpha = 0.45f)))))
        Column(Modifier.padding(if (Ls.metrics.isMobile) 18.dp else 28.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            HeroText(item)
            HeroProgress(item)
            HeroStats(item, speed)
            HeroButtons(item, actions)
        }
    }
}

@Composable
private fun HeroText(item: DownloadItem) {
    val t = SourcesText.current
    val colors = Ls.colors
    val running = item.state == DownloadState.Running
    LsText(DownloadsLogic.stateLabel(item, t), style = Ls.type.eyebrow.copy(fontSize = if (running) 12.sp else 13.sp, letterSpacing = if (running) 0.08.em else 0.em), color = if (running) colors.accent else colors.muted, uppercase = running, maxLines = 1)
    LsText(DownloadsLogic.heroTitle(item), style = Ls.type.heroTitle.copy(fontSize = if (Ls.metrics.isMobile) 26.sp else 34.sp, fontWeight = FontWeight.Bold, lineHeight = 1.1.em), maxLines = 2)
    HeroChips(item)
    item.filename?.let { LsText(it, style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.dim, maxLines = 1) }
}

/** Pastilles qualité (accentuée), langue, origine. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroChips(item: DownloadItem) {
    val chips = DownloadsLogic.chips(item)
    if (chips.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        chips.forEachIndexed { i, c -> HeroChip(c, accent = i == 0 && item.match.quality != null) }
    }
}

@Composable
private fun HeroChip(text: String, accent: Boolean) {
    val colors = Ls.colors
    LsText(
        text, Modifier.clip(RoundedCornerShape(50)).background(if (accent) colors.accent else colors.ink.copy(alpha = 0.1f)).padding(horizontal = 10.dp, vertical = 3.dp),
        style = Ls.type.meta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = if (accent) colors.onAccent else colors.soft, maxLines = 1,
    )
}

@Composable
private fun HeroProgress(item: DownloadItem) {
    val colors = Ls.colors
    val pct = DownloadFormat.percent(item)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsProgressBar((pct ?: 0) / 100f, Modifier.fillMaxWidth(), height = 8.dp, rounded = true, track = colors.ink.copy(alpha = 0.12f))
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (pct != null) LsText("$pct %", style = Ls.type.body15.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold), maxLines = 1)
            LsText(DownloadFormat.subtitle(item, !SourcesText.current.en), style = Ls.type.meta.copy(fontSize = 14.sp), color = colors.muted, maxLines = 1)
        }
    }
}

/** Chiffres (`.dl-stats`) : débit, restant, taille, emplacement. */
@Composable
private fun HeroStats(item: DownloadItem, speed: Long) {
    val t = SourcesText.current
    val french = !t.en
    val running = item.state == DownloadState.Running
    val eta = DownloadFormat.etaSeconds(item, speed)?.takeIf { running }
    val size = item.bytesTotal ?: item.estimatedSize
    val cells = listOf(
        t.speed to (if (running && speed > 0) DownloadFormat.bytes(speed, french) + "/s" else "—"),
        t.remaining to (eta?.let { DownloadFormat.duration(it) } ?: "—"),
        t.size to (size?.let { DownloadFormat.bytes(it, french) } ?: "—"),
        t.where to whereLabel(t),
    )
    val mobile = Ls.metrics.isMobile
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        cells.chunked(if (mobile) 2 else 4).forEach { line ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                line.forEach { (k, v) -> StatCell(k, v, Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun StatCell(label: String, value: String, modifier: Modifier) {
    val colors = Ls.colors
    Column(
        modifier.clip(RoundedCornerShape(12.dp)).background(colors.bg.copy(alpha = 0.55f)).border(1.dp, colors.ink.copy(alpha = 0.06f), RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        LsText(label, style = Ls.type.eyebrow.copy(fontSize = 11.sp, letterSpacing = 0.06.em), color = colors.dim, uppercase = true, maxLines = 1)
        LsText(value, style = Ls.type.body15.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold), maxLines = 3)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroButtons(item: DownloadItem, actions: DownloadActions) {
    val t = SourcesText.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when (item.state) {
            DownloadState.Running, DownloadState.Pending -> LsButton(t.pauseAction, { actions.apply(item.id, DownloadAction.Pause) }, icon = LsIcons.Pause, size = LsButtonSize.Compact)
            DownloadState.Paused, DownloadState.Error -> LsButton(if (item.state == DownloadState.Error) t.retry else t.resumeAction, { actions.apply(item.id, DownloadAction.Resume) }, icon = LsIcons.Play, size = LsButtonSize.Compact)
            DownloadState.Done -> LsButton(t.playOffline, { actions.play(item) }, icon = LsIcons.Play, size = LsButtonSize.Compact)
        }
        LsButton(t.cancelAction, { actions.apply(item.id, DownloadAction.Remove) }, kind = LsButtonKind.Ghost, icon = LsIcons.Close, size = LsButtonSize.Compact)
    }
    item.error?.let { LsText(t.downloadError(it.name), style = Ls.type.bodySmall.copy(fontSize = 13.sp), color = Ls.colors.dangerText) }
}

/** File d'attente ou terminés : titre de section et lignes. */
@Composable
internal fun DownloadSection(title: String, items: List<DownloadItem>, actions: DownloadActions, queued: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText("$title  ${items.size}", style = Ls.type.sectionTitle.copy(fontSize = 20.sp), maxLines = 1)
        items.forEachIndexed { i, item -> DownloadRow(item, i, items.size, actions, queued) }
    }
}

/** Ligne (`.dl-row`) : affiche, titre, sous-titre et état, ordre (file) ou lecture hors ligne (terminés), suppression. */
@Composable
private fun DownloadRow(item: DownloadItem, index: Int, count: Int, actions: DownloadActions, queued: Boolean) {
    val t = SourcesText.current
    val colors = Ls.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DownloadPoster(item, small = !queued)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            LsText(item.title.title, style = Ls.type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 1)
            LsText(listOf(DownloadsLogic.stateLabel(item, t), DownloadFormat.subtitle(item, !t.en)).filter { it.isNotBlank() }.joinToString(" · "), style = Ls.type.meta.copy(fontSize = 12.5.sp), color = colors.dim, maxLines = 1)
            if (queued && item.bytesDone > 0) LsProgressBar(DownloadsLogic.ringFraction(item), Modifier.widthIn(max = 320.dp), rounded = true, track = colors.line2)
        }
        if (queued) QueueButtons(item, index, count, actions) else LsRoundButton(LsIcons.Play, { actions.play(item) }, t.playOffline, size = 40.dp)
        LsRoundButton(LsIcons.Close, { actions.apply(item.id, DownloadAction.Remove) }, if (queued) t.cancelAction else t.deleteAction, size = 40.dp)
    }
}

@Composable
private fun QueueButtons(item: DownloadItem, index: Int, count: Int, actions: DownloadActions) {
    val t = SourcesText.current
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (index > 0) {
            LsButton(t.first, { actions.apply(item.id, DownloadAction.Top) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton("▲", { actions.apply(item.id, DownloadAction.Move(-1)) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = t.earlier)
        }
        if (index < count - 1) LsButton("▼", { actions.apply(item.id, DownloadAction.Move(1)) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = t.later)
        PauseResume(item, actions)
    }
}

@Composable
private fun PauseResume(item: DownloadItem, actions: DownloadActions) {
    val t = SourcesText.current
    val paused = DownloadsLogic.isStopped(item)
    LsRoundButton(if (paused) LsIcons.Play else LsIcons.Pause, { actions.apply(item.id, if (paused) DownloadAction.Resume else DownloadAction.Pause) }, if (paused) t.resumeAction else t.pauseAction, size = 40.dp)
}
