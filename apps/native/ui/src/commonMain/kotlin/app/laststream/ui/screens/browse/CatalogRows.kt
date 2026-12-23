package app.laststream.ui.screens.browse

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.ContinueCard
import app.laststream.ui.design.LandscapeCard
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.design.Top10Card
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.screens.detail.LocalCardPreviewHost
import app.laststream.ui.screens.detail.cardPreviewTarget
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.focusKey
import kotlin.math.roundToInt

/** « 7,6 » : note sur 10 à la française (une décimale). */
fun formatScore(v: Double): String {
    val tenth = (v * 10).roundToInt()
    return "${tenth / 10},${tenth % 10}"
}

/** Sous-titre d'une affiche (`.card-sub`) : « Film · 2025 ». */
fun subtitleOf(it: TitleSummary): String {
    val t = ShellText.current
    val kind = if (it.type == MediaType.Series) t.show else t.movie
    return if (it.year != null) "$kind · ${it.year}" else kind
}

/** Infos révélées au focus (`.t-meta`) : « 2025 · ★ 7,6 ». */
fun overlayOf(it: TitleSummary): String? {
    val parts = listOfNotNull(it.year?.toString(), it.rating?.takeIf { r -> r > 0 }?.let { r -> "★ " + formatScore(r) })
    return parts.joinToString(" · ").ifEmpty { null }
}

/** Clé de focus d'une carte : la même carte dans la même rangée garde sa clé d'un retour à l'autre. */
fun cardKey(rowId: String, it: TitleSummary): String = "$rowId:${it.type}:${it.id}"

/**
 * Une rangée du catalogue selon son style : affiches, vignettes, Top 10 ou « Reprendre ». Chaque carte est marquée dans
 * [memory] (retour sur la même carte), et [onOpen] ouvre la fiche (ou lance la lecture pour « Reprendre »).
 */
@Composable
fun TitleRow(
    row: HomeRow,
    memory: FocusMemory,
    onOpen: (TitleSummary) -> Unit,
    modifier: Modifier = Modifier,
    onPlay: ((TitleSummary) -> Unit)? = null,
    onRemove: ((TitleSummary) -> Unit)? = null,
) {
    val metrics = LocalLsMetrics.current
    val previewHost = LocalCardPreviewHost.current
    val contextHost = LocalCardContextHost.current
    val openItem: (TitleSummary) -> Unit = {
        previewHost?.dismiss()
        onOpen(it)
    }
    val playItem: (TitleSummary) -> Unit = {
        previewHost?.dismiss()
        (onPlay ?: onOpen)(it)
    }
    val inContinue = row.style == RowStyle.Continue
    ContentRow(row.items, modifier, title = row.title, key = { "${it.type}:${it.id}" }) { index, item ->
        val m = Modifier
            .focusKey(memory, cardKey(row.id, item))
            .cardPreviewTarget(item)
            .cardContextTarget(item, inContinue = inContinue, rowTitle = row.title)
        val openCtx: (() -> Unit)? = contextHost?.let { host ->
            {
                previewHost?.dismiss()
                host.open(item, inContinue = inContinue, rowTitle = row.title)
            }
        }
        when (row.style) {
            RowStyle.Continue -> ContinueCard(
                title = item.title,
                imageUrl = item.backdropUrl,
                progress = item.progress ?: 0f,
                onClick = { playItem(item) },
                modifier = m,
                logoUrl = item.logoUrl,
                code = if (item.resumeSeason != null && item.resumeEpisode != null) "S${item.resumeSeason} · É${item.resumeEpisode}" else null,
                left = item.progress?.let { p -> "${(p * 100).roundToInt()} %" },
                onRemove = onRemove?.let { r -> { r(item) } },
                onMore = openCtx,
            )
            RowStyle.Top10 -> Top10Card(index + 1, item.title, item.posterUrl, { openItem(item) }, m, onLongClick = openCtx)
            RowStyle.Landscape, RowStyle.Hero -> LandscapeCard(item.title, item.backdropUrl, { openItem(item) }, m, logoUrl = item.logoUrl, overlay = overlayOf(item), onLongClick = openCtx)
            RowStyle.Posters -> PosterCard(
                item.title, item.posterUrl, { openItem(item) }, m,
                subtitle = subtitleOf(item),
                overlay = overlayOf(item),
                progress = item.progress,
                width = metrics.posterWidth,
                onLongClick = openCtx,
            )
        }
    }
}

/**
 * Apparition d'un bloc (`.m-in` : `m-rise`, 18 dp vers le haut et fondu, 420 ms) la première fois seulement : [seen]
 * garde les blocs déjà montrés (retour sur la page sans rejouer l'animation).
 */
@Composable
fun Modifier.riseIn(key: String, seen: MutableSet<String>, delayMs: Int = 0): Modifier {
    val reduced = LocalLsPerf.current.reducedMotion
    val k = remember(key) { Animatable(if (reduced || key in seen) 1f else 0f) }
    LaunchedEffect(key) {
        if (k.value < 1f) {
            k.animateTo(1f, LsMotion.tween(LsDurations.SLOW, LsEasing.Out, delay = delayMs))
        }
        seen += key
    }
    return graphicsLayer {
        alpha = k.value
        translationY = (1f - k.value) * 18.dp.toPx()
    }
}

/** Squelettes d'une page de rangées (`.hub-sk`) : quelques rangées d'affiches, un seul reflet partagé. */
@Composable
fun SkeletonRows(count: Int = 3, modifier: Modifier = Modifier) {
    val metrics = LocalLsMetrics.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        repeat(count) { SkeletonRow() }
    }
}

/** Titre de page (`.hub-title`) qui glisse en place à l'arrivée (hors TV, comme le web). */
@Composable
fun PageTitle(text: String, seen: MutableSet<String>, modifier: Modifier = Modifier, gutter: Boolean = true) {
    val metrics = LocalLsMetrics.current
    val m = if (metrics.isTv) modifier else modifier.riseIn("title:$text", seen)
    val pad = if (gutter) metrics.gutter else 0.dp
    LsText(text, m.padding(start = pad, end = pad), style = LocalLsType.current.pageTitle, maxLines = 1)
}

/** Bloc d'attente plein (une rangée de vignettes), utilisé sous la une pendant le chargement. */
@Composable
fun SkeletonBlock(modifier: Modifier) {
    LsSkeleton(modifier, radius = 0.dp, shimmer = rememberShimmer())
}
