package app.laststream.ui.screens.search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.discover.ServiceCard
import kotlin.math.abs

private val COLLECTION_PALETTES: List<Pair<Color, Color>> = listOf(
    Color(0xFF1D2B64) to Color(0xFF4A3F78),
    Color(0xFF134E5E) to Color(0xFF2B6F77),
    Color(0xFF3A1C71) to Color(0xFF7B2869),
    Color(0xFF1E3C72) to Color(0xFF2A5298),
    Color(0xFF4B1248) to Color(0xFF7A284E),
    Color(0xFF0F2027) to Color(0xFF2C5364),
)

internal fun collectionPalette(title: String): Pair<Color, Color> =
    COLLECTION_PALETTES[abs(title.hashCode()) % COLLECTION_PALETTES.size]

/**
 * Carte visuelle de studio (logo TMDB + dégradé de marque + libellé), remplace les puces texte brutes.
 */
@Composable
internal fun StudioBrandCard(
    studio: SearchStudioItem,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val metrics = LocalLsMetrics.current
    val width = if (metrics.isMobile) 144.dp else 184.dp
    val start = Color(studio.gradientStart)
    val end = Color(studio.gradientEnd)
    val shape = RoundedCornerShape(12.dp)

    FocusableCard(onClick, modifier.width(width), grow = metrics.landGrow, contentDescription = studio.name) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .cardMedia(12.dp)
                .background(Brush.linearGradient(listOf(start, end)))
                .border(1.dp, Color.White.copy(alpha = 0.14f), shape),
        ) {
            if (!studio.logoUrl.isNullOrBlank()) {
                LsImage(
                    url = studio.logoUrl,
                    contentDescription = null,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop,
                )
            }
            Box(
                Modifier
                    .matchParentSize()
                    .background(
                        Brush.verticalGradient(
                            0.55f to Color.Transparent,
                            1f to Color.Black.copy(alpha = 0.68f),
                        ),
                    ),
            )
            LsText(
                text = studio.name,
                modifier = Modifier.align(Alignment.BottomStart).padding(horizontal = 12.dp, vertical = 8.dp),
                style = LocalLsType.current.tileName.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                color = Color.White,
                maxLines = 1,
            )
        }
    }
}

/**
 * Carte visuelle de service de streaming : réutilise [ServiceCard] (visuels 16:9 nuvio-assets/nuvio-art et animations).
 */
@Composable
internal fun StreamingServiceCard(
    service: StreamingService,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val width = if (LocalLsMetrics.current.isMobile) 156.dp else 196.dp
    ServiceCard(service = service, onClick = onClick, modifier = modifier, width = width)
}

/**
 * Tuile 16:9 d'une collection dans l'exploration à vide : couverture visuelle [CollectionFolder.cover] + voile + titre.
 */
@Composable
internal fun CollectionCoverCard(
    folder: CollectionFolder,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val metrics = LocalLsMetrics.current
    val width = if (metrics.isMobile) 164.dp else 212.dp
    val (c1, c2) = collectionPalette(folder.title)
    val isSaga = folder.categoryId == Collections.SAGAS_CATEGORY
    val shape = RoundedCornerShape(12.dp)

    FocusableCard(onClick, modifier.width(width), grow = metrics.landGrow, contentDescription = folder.title) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .cardMedia(12.dp)
                .background(Brush.linearGradient(listOf(c1, c2)))
                .border(1.dp, Color.White.copy(alpha = 0.10f), shape),
        ) {
            if (!folder.cover.isNullOrBlank()) {
                LsImage(folder.cover, null, Modifier.matchParentSize())
            }
            Box(
                Modifier
                    .matchParentSize()
                    .background(
                        Brush.verticalGradient(
                            0.25f to Color.Transparent,
                            1f to Color.Black.copy(alpha = 0.85f),
                        ),
                    ),
            )
            Column(
                Modifier.align(Alignment.BottomStart).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                if (isSaga) {
                    LsText(
                        text = "SAGA",
                        style = LocalLsType.current.eyebrow.copy(fontSize = 9.sp, letterSpacing = 1.sp),
                        color = Color.White.copy(alpha = 0.82f),
                        maxLines = 1,
                    )
                }
                LsText(
                    text = folder.title,
                    style = LocalLsType.current.tileName.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                    color = Color.White,
                    maxLines = 2,
                )
            }
        }
    }
}
