package app.laststream.ui.screens.search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import kotlin.math.roundToInt

/**
 * Carte mise en avant « MEILLEUR RÉSULTAT » en tête des résultats de recherche (web : `.srch-best`).
 */
@Composable
internal fun BestResultCard(
    item: TitleSummary,
    french: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val mobile = LocalLsMetrics.current.isMobile
    val shape = RoundedCornerShape(16.dp)
    val container = modifier
        .fillMaxWidth()
        .clip(shape)
        .background(colors.surface)
        .border(1.dp, colors.line, shape)
        .padding(16.dp)

    if (mobile) {
        Column(container, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BestResultThumb(item, Modifier.fillMaxWidth())
            BestResultInfo(item, french, onOpen, Modifier.fillMaxWidth())
        }
    } else {
        Row(
            container,
            horizontalArrangement = Arrangement.spacedBy(20.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BestResultThumb(item, Modifier.width(270.dp))
            BestResultInfo(item, french, onOpen, Modifier.weight(1f))
        }
    }
}

@Composable
private fun BestResultThumb(item: TitleSummary, modifier: Modifier) {
    val art = item.backdropUrl ?: item.posterUrl
    Box(
        modifier
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(12.dp))
            .background(LocalLsColors.current.surface2),
    ) {
        LsImage(
            url = art,
            contentDescription = item.title,
            modifier = Modifier.matchParentSize(),
            fallback = { CardFallbackTitle(item.title) },
        )
        Box(
            Modifier
                .matchParentSize()
                .background(
                    Brush.verticalGradient(
                        0.45f to Color.Transparent,
                        1f to Color.Black.copy(alpha = 0.55f),
                    ),
                ),
        )
    }
}

@Composable
private fun BestResultInfo(
    item: TitleSummary,
    french: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metaText = formatBestMeta(item, french)

    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BestResultBadge(if (french) "MEILLEUR RÉSULTAT" else "BEST RESULT")
        LsText(
            text = item.title,
            style = type.rowTitle.copy(fontSize = 22.sp, fontWeight = FontWeight.ExtraBold),
            color = colors.textHi,
            maxLines = 2,
        )
        if (metaText.isNotEmpty()) {
            LsText(
                text = metaText,
                style = type.bodySmall.copy(fontSize = 13.sp, fontWeight = FontWeight.Medium),
                color = colors.muted,
                maxLines = 1,
            )
        }
        val overview = item.overview?.trim().orEmpty()
        if (overview.isNotEmpty()) {
            LsText(
                text = overview,
                style = type.bodySmall.copy(fontSize = 14.sp, lineHeight = 19.sp),
                color = colors.muted,
                maxLines = 2,
            )
        }
        Box(Modifier.padding(top = 4.dp)) {
            val btnLabel = if (french) "Plus d'infos" else "More info"
            LsButton(
                text = btnLabel,
                onClick = onOpen,
                kind = LsButtonKind.Primary,
                size = LsButtonSize.Small,
                icon = LsIcons.Info,
                contentDescription = "${item.title} · $btnLabel",
            )
        }
    }
}

@Composable
private fun BestResultBadge(label: String) {
    val shape = RoundedCornerShape(50)
    Box(
        Modifier
            .clip(shape)
            .background(Color(0xD90E1016))
            .border(1.dp, Color.White.copy(alpha = 0.16f), shape)
            .padding(horizontal = 10.dp, vertical = 4.dp),
    ) {
        LsText(
            text = label,
            style = LocalLsType.current.eyebrow.copy(fontSize = 10.sp, letterSpacing = 1.1.sp, fontWeight = FontWeight.Bold),
            color = Color.White,
            maxLines = 1,
            uppercase = true,
        )
    }
}

private fun formatBestMeta(item: TitleSummary, french: Boolean): String {
    val kind = when (item.type) {
        MediaType.Movie -> if (french) "Film" else "Movie"
        MediaType.Series -> if (french) "Série" else "Series"
    }
    val ratingStr = item.rating?.takeIf { it > 0.0 }?.let { raw ->
        val tenths = (raw * 10.0).roundToInt()
        val sep = if (french) "," else "."
        "★ ${tenths / 10}$sep${tenths % 10}"
    }
    return listOfNotNull(kind, item.year?.toString(), ratingStr).joinToString(" · ")
}

/** Rangée « Collections » dans les résultats : cartes 16:9 en mosaïque 2/3 images (ex. `SAGA ...`). */
@Composable
internal fun MatchingCollectionsStrip(
    collections: List<CollectionFolder>,
    onOpenFolder: (CollectionFolder) -> Unit,
    previewArt: List<String> = emptyList(),
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText("Collections", style = LocalLsType.current.rowTitle, maxLines = 1)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            for (folder in collections) {
                CollectionCollageCard(
                    folder = folder,
                    previewArt = previewArt,
                    onClick = { onOpenFolder(folder) },
                )
            }
        }
    }
}

@Composable
private fun CollectionCollageCard(
    folder: CollectionFolder,
    previewArt: List<String>,
    onClick: () -> Unit,
) {
    val metrics = LocalLsMetrics.current
    val width = if (metrics.isMobile) 190.dp else 236.dp
    val isSaga = folder.categoryId == Collections.SAGAS_CATEGORY
    val collage = buildCollageUrls(folder, previewArt, preferCollage = isSaga)
    val kicker = if (isSaga) "SAGA" else "COLLECTION"
    val (c1, c2) = collectionPalette(folder.title)

    FocusableCard(onClick, Modifier.width(width), grow = metrics.landGrow, contentDescription = folder.title) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .cardMedia(12.dp)
                .background(Brush.linearGradient(listOf(c1, c2))),
        ) {
            when {
                collage.size >= 2 -> CollagePanels(collage)
                folder.cover != null -> LsImage(folder.cover, null, Modifier.matchParentSize())
            }
            Box(
                Modifier
                    .matchParentSize()
                    .background(
                        Brush.verticalGradient(
                            0.1f to Color.Black.copy(alpha = 0.15f),
                            0.55f to Color.Black.copy(alpha = 0.45f),
                            1f to Color.Black.copy(alpha = 0.88f),
                        ),
                    ),
            )
            Column(
                Modifier.align(Alignment.BottomStart).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                BestResultBadge(kicker)
                LsText(
                    text = folder.title,
                    style = LocalLsType.current.tileName.copy(fontSize = 15.sp, fontWeight = FontWeight.ExtraBold),
                    color = Color.White,
                    maxLines = 2,
                )
            }
        }
    }
}

@Composable
private fun CollagePanels(urls: List<String>) {
    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        for (url in urls.take(3)) {
            LsImage(url = url, contentDescription = null, modifier = Modifier.weight(1f).fillMaxHeight())
        }
    }
}

private fun buildCollageUrls(folder: CollectionFolder, previewArt: List<String>, preferCollage: Boolean): List<String> {
    if (!preferCollage && folder.cover != null) return listOf(folder.cover!!)
    return (listOfNotNull(folder.cover) + previewArt).distinct().take(3)
}
