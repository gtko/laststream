package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex

/** Opacité animée d'un élément révélé par la carte active (`.t-meta`, ▶ central). */
@Composable
private fun revealAlpha(visible: Boolean, ms: Int): Float {
    val reduced = LocalLsPerf.current.reducedMotion
    val a by animateFloatAsState(if (visible) 1f else 0f, LsMotion.tween(ms, LsEasing.Standard, reduced = reduced), label = "reveal")
    return a
}

/** Bandeau d'infos du bas révélé au focus (`.t-meta` : « Aventure · 2025 · ★ 7,6 »). */
@Composable
private fun BoxScope.TileMeta(text: String, visible: Boolean, topPadding: Dp = 26.dp) {
    val colors = LocalLsColors.current
    val a = revealAlpha(visible, LsDurations.META)
    Box(
        Modifier
            .align(Alignment.BottomStart)
            .fillMaxWidth()
            .zIndex(3f)
            .graphicsLayer { alpha = a }
            .background(Brush.verticalGradient(listOf(colors.bg.copy(alpha = 0f), colors.bg.copy(alpha = 0.95f))))
            .padding(start = 10.dp, end = 10.dp, top = topPadding, bottom = 8.dp),
    ) {
        LsText(text, style = LocalLsType.current.tileOverlay, color = colors.soft, maxLines = 1)
    }
}

/** Titre sous l'affiche (`.card-title`) : `--soft`, `--text` quand la carte est active. */
@Composable
private fun CardTitle(title: String, active: Boolean, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val c by animateColorAsState(if (active) colors.text else colors.soft, LsMotion.tween(LsDurations.FAST, LsEasing.Standard), label = "cardTitle")
    LsText(title, modifier, style = LocalLsType.current.cardTitle, color = c, maxLines = 1)
}

/**
 * Affiche 2:3 (`.card`) : image progressive, titre dessous, infos révélées au focus, pastille, barre de reprise.
 * Largeur : 200 dp (150 sur téléphone).
 */
@Composable
fun PosterCard(
    title: String,
    imageUrl: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    painter: Painter? = null,
    subtitle: String? = null,
    overlay: String? = null,
    badge: String? = null,
    progress: Float? = null,
    showTitle: Boolean = true,
    width: Dp = LocalLsMetrics.current.posterWidth,
    onLongClick: (() -> Unit)? = null,
) {
    val radius = LocalLsMetrics.current.cardRadius
    FocusableCard(onClick, modifier.width(width), onLongClick = onLongClick, contentDescription = title) {
        Column {
            Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(radius)) {
                LsImage(imageUrl, title, Modifier.matchParentSize().cardArt(imageUrl, radius), painter = painter, fallback = { CardFallbackTitle(title) })
                if (overlay != null) TileMeta(overlay, active)
                if (badge != null) LsBadge(badge, Modifier.align(Alignment.TopStart).padding(8.dp))
                if (progress != null) LsProgressBar(progress, Modifier.align(Alignment.BottomStart).zIndex(5f))
            }
            if (showTitle) {
                CardTitle(title, active, Modifier.padding(top = 10.dp))
                if (subtitle != null) {
                    LsText(subtitle, Modifier.padding(top = 2.dp), style = LocalLsType.current.cardMeta, color = LocalLsColors.current.dim, maxLines = 1)
                }
            }
        }
    }
}

/**
 * Vignette 16:9 (`.card.tile-land`) : voile du bas, titre ou logo en surimpression, infos au focus. 320 dp (240 sur
 * téléphone), agrandie de 3 % seulement hors TV (elle déborderait sur sa voisine).
 */
@Composable
fun LandscapeCard(
    title: String,
    imageUrl: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    painter: Painter? = null,
    logoUrl: String? = null,
    logoPainter: Painter? = null,
    overlay: String? = null,
    progress: Float? = null,
    width: Dp = LocalLsMetrics.current.landWidth,
    onLongClick: (() -> Unit)? = null,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    FocusableCard(onClick, modifier.width(width), grow = metrics.landGrow, onLongClick = onLongClick, contentDescription = title) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(metrics.cardRadius)) {
            LsImage(imageUrl, title, Modifier.matchParentSize().cardArt(imageUrl), painter = painter)
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.45f to colors.bg.copy(alpha = 0.1f), 1f to colors.bg.copy(alpha = 0.9f))))
            Box(Modifier.align(Alignment.BottomStart).padding(start = 12.dp, end = 56.dp, bottom = 34.dp)) {
                if (logoUrl != null || logoPainter != null) {
                    TitleLogo(logoUrl, title, maxHeight = 52.dp, maxWidth = width * 0.7f, painter = logoPainter)
                } else {
                    LsText(title, style = LocalLsType.current.tileName, maxLines = 2)
                }
            }
            if (overlay != null) TileMeta(overlay, active || metrics.isMobile, topPadding = 10.dp)
            if (progress != null) LsProgressBar(progress, Modifier.align(Alignment.BottomStart).zIndex(5f))
        }
    }
}

/**
 * « Reprendre la lecture » (`.cont-card`) : 16:9, nom (ou logo), épisode et temps restant, barre de progression, ▶ central
 * au focus ou au survol (jamais au toucher), × et ••• (toujours visibles au toucher, sinon carte active).
 */
@Composable
fun ContinueCard(
    title: String,
    imageUrl: String?,
    progress: Float,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    painter: Painter? = null,
    code: String? = null,
    left: String? = null,
    logoUrl: String? = null,
    isNew: String? = null,
    onRemove: (() -> Unit)? = null,
    onMore: (() -> Unit)? = null,
    width: Dp = LocalLsMetrics.current.continueWidth,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val input = LocalInputMode.current
    FocusableCard(onClick, modifier.width(width), grow = metrics.landGrow, onLongClick = onMore, contentDescription = title) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(metrics.cardRadius)) {
            LsImage(imageUrl, title, Modifier.matchParentSize(), painter = painter)
            Box(
                Modifier.matchParentSize().background(
                    Brush.verticalGradient(0f to colors.bg.copy(alpha = 0f), 0.34f to colors.bg.copy(alpha = 0f), 0.62f to colors.bg.copy(alpha = 0.5f), 1f to colors.bg.copy(alpha = 0.92f)),
                ),
            )
            val playAlpha = revealAlpha(active && !input.isTouch, LsDurations.CONT_PLAY)
            Box(
                Modifier.align(Alignment.Center).size(54.dp).graphicsLayer { alpha = playAlpha }
                    .clip(CircleShape).background(colors.bg.copy(alpha = 0.7f)).border(2.dp, colors.ink.copy(alpha = 0.85f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { LsIcon(LsIcons.Play, Modifier.offset(x = 2.dp), tint = colors.text, size = 26.dp) }
            Column(Modifier.align(Alignment.BottomStart).padding(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (logoUrl != null) TitleLogo(logoUrl, title, maxHeight = 34.dp, maxWidth = width * 0.7f, alignment = Alignment.CenterStart)
                else LsText(title, style = type.tileName, maxLines = 1)
                if (code != null) LsText(code, style = type.contCode, color = colors.text, maxLines = 1)
                if (left != null) LsText(left, style = type.contLeft, color = colors.muted, maxLines = 1)
            }
            LsProgressBar(progress, Modifier.align(Alignment.BottomStart).zIndex(5f))
            val iconsAlpha = revealAlpha(active || input.isTouch, LsDurations.META)
            if (onRemove != null) TileIconButton(LsIcons.Close, "Retirer", onRemove, Modifier.align(Alignment.TopStart), iconsAlpha, 14.dp)
            if (onMore != null) TileIconButton(LsIcons.Dots, "Plus d'actions", onMore, Modifier.align(Alignment.TopEnd), iconsAlpha, 18.dp, pill = true)
            if (isNew != null) LsBadge(isNew, Modifier.align(Alignment.TopStart).padding(start = if (onRemove != null) 44.dp else 10.dp, top = 10.dp))
        }
    }
}

/** Petits boutons × et ••• d'une carte (`.t-remove`, `.t-more`), zone de 44 dp, sautés par la télécommande. */
@Composable
private fun TileIconButton(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier, alpha: Float, iconSize: Dp, pill: Boolean = false) {
    val colors = LocalLsColors.current
    Box(
        modifier.size(44.dp).graphicsLayer { this.alpha = alpha }.clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        val shape = if (pill) androidx.compose.foundation.shape.RoundedCornerShape(50) else CircleShape
        Box(
            Modifier.then(if (pill) Modifier.width(34.dp).height(24.dp) else Modifier.size(28.dp))
                .clip(shape).background(colors.bg.copy(alpha = 0.8f)).border(1.dp, colors.ink.copy(alpha = 0.28f), shape),
            contentAlignment = Alignment.Center,
        ) { LsIcon(icon, tint = colors.text, size = iconSize, contentDescription = label) }
    }
}

/**
 * Top 10 (`.top-item`) : grand chiffre Sora creux (contour #5b566a, rempli de la couleur du fond, comme
 * `paint-order: stroke fill`) et affiche qui le chevauche de 22 dp.
 */
@Composable
fun Top10Card(
    rank: Int,
    title: String,
    imageUrl: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    painter: Painter? = null,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val rankStyle = LocalLsType.current.rank
    val strokePx = with(androidx.compose.ui.platform.LocalDensity.current) { 6.dp.toPx() } * metrics.top10RankSize.value / 190f
    FocusableCard(onClick, modifier.width(metrics.top10Width).height(metrics.top10Height), contentDescription = "$rank. $title") {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomStart) {
        Row(verticalAlignment = Alignment.Bottom) {
            Box(Modifier.zIndex(0f)) {
                LsText("$rank", style = rankStyle.copy(drawStyle = Stroke(width = strokePx)), color = colors.rankStroke, maxLines = 1)
                LsText("$rank", style = rankStyle, color = colors.bg, maxLines = 1)
            }
            Box(
                Modifier.offset(x = (-22).dp).zIndex(1f).width(metrics.top10MediaWidth).height(metrics.top10MediaHeight).cardMedia(8.dp),
            ) {
                LsImage(imageUrl, title, Modifier.matchParentSize().cardArt(imageUrl, 8.dp), painter = painter, fallback = { CardFallbackTitle(title) })
            }
        }
        }
    }
}

/**
 * Avatar d'un profil (`.avatar`, `.ss-av`) : initiale sur la couleur du profil ; [imageUrl] (collection ou DiceBear,
 * avatar-art.ts) se pose par-dessus dès qu'elle est chargée et masque l'initiale (`[data-art] .ss-ini`), l'initiale reste
 * en cas d'échec.
 */
@Composable
fun LsAvatar(name: String, color: Color, modifier: Modifier = Modifier, size: Dp = 44.dp, round: Boolean = false, imageUrl: String? = null) {
    val shape = if (round) CircleShape else androidx.compose.foundation.shape.RoundedCornerShape(size * 12f / 44f)
    Box(modifier.size(size).clip(shape).background(color), contentAlignment = Alignment.Center) {
        val painter = imageUrl?.let { coil3.compose.rememberAsyncImagePainter(it) }
        val loaded = painter != null && painter.state.collectAsState().value is coil3.compose.AsyncImagePainter.State.Success
        if (!loaded) {
            LsText(
                name.trim().take(1).uppercase().ifEmpty { "?" },
                style = LocalLsType.current.button.copy(fontSize = androidx.compose.ui.unit.TextUnit(size.value * 16f / 44f, androidx.compose.ui.unit.TextUnitType.Sp)),
                color = LocalLsColors.current.textHi,
                maxLines = 1,
            )
        }
        if (painter != null) {
            androidx.compose.foundation.Image(painter, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        }
    }
}
