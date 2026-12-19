package app.laststream.ui.screens.discover

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsAnimatedImage
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.delay

/** Le GIF d'une tuile part 150 ms après le survol ou le focus (`GIF_DELAY_MS` de collections.ts). */
private const val GIF_DELAY_MS = 150L

/** Fondu d'apparition du GIF (`.ct-gif` : opacity 0,3 s). */
private const val GIF_FADE_MS = 300

/** Agrandissement d'une tuile paysage au survol / focus (`.ct:hover` : scale 1,04). */
private const val CT_GROW = 1.04f

/** Agrandissement d'une tuile de service (`.svc:hover` : scale 1,05). */
private const val SVC_GROW = 1.05f

/** Empreinte FNV-1a d'un titre (`hashTitle` de typo.ts, sur les points de code). */
fun hashTitle(title: String): Long {
    var h = 2166136261L
    var i = 0
    while (i < title.length) {
        val cp = title.codePointAtCompat(i)
        h = ((h xor cp.toLong()) * 16777619L) and 0xFFFFFFFFL
        i += if (cp > 0xFFFF) 2 else 1
    }
    return h
}

private fun String.codePointAtCompat(i: Int): Int {
    val c = this[i]
    if (c.isHighSurrogate() && i + 1 < length && this[i + 1].isLowSurrogate()) {
        return 0x10000 + ((c.code - 0xD800) shl 10) + (this[i + 1].code - 0xDC00)
    }
    return c.code
}

/** Deux teintes sombres propres au titre (`palette` de typo.ts) : hsl(h, 24–37 %, 21 %) puis hsl(h+38, +4 %, 10 %). */
fun titlePalette(title: String): Pair<Color, Color> {
    val h = hashTitle(title)
    val hue = (h % 360).toFloat()
    val sat = 24 + ((h ushr 9) % 14).toInt()
    return Color.hsl(hue, sat / 100f, 0.21f) to Color.hsl((hue + 38f) % 360f, (sat + 4) / 100f, 0.10f)
}

/** Largeur d'une tuile paysage moyenne (`.ct-m` : clamp(210px, 19vw, 340px)). */
@Composable
fun collectionTileWidth(): Dp {
    val vw = LocalLsScreen.current?.width ?: 1280.dp
    return (vw * 0.19f).coerceIn(210.dp, 340.dp)
}

/**
 * Tuile paysage d'un dossier (`.ct`, folderTile de collections.ts) : dégradé propre au titre, couverture, voile du bas et
 * nom (masqué quand la couverture est une marque, ou remplacé par le logo sans couverture) ; agrandie à 1,04 au survol /
 * focus, son GIF se pose en fondu 150 ms après (sauf TV et mouvement réduit), et s'arrête dès qu'elle n'est plus active.
 */
@Composable
fun CollectionTile(folder: CollectionFolder, onClick: () -> Unit, modifier: Modifier = Modifier, brand: Boolean = false) {
    val (c1, c2) = remember(folder.title) { titlePalette(folder.title) }
    val shape = RoundedCornerShape(14.dp)
    FocusableCard(onClick, modifier, grow = CT_GROW, contentDescription = folder.title) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).shadow(if (active) 17.dp else 9.dp, shape, clip = false)
                .cardMedia(14.dp).background(Brush.linearGradient(listOf(c1, c2))),
        ) {
            if (folder.cover != null) LsImage(folder.cover, null, Modifier.matchParentSize())
            folder.gif?.let { TileGif(it, active) }
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to Color.Transparent, 0.42f to Color.Transparent, 1f to LocalLsColors.current.bg.copy(alpha = 0.62f))))
            TileLabel(folder, brand)
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.TileLabel(folder: CollectionFolder, brand: Boolean) {
    val type = LocalLsType.current
    val logoOnly = folder.logo != null && folder.cover == null
    when {
        logoOnly -> LsImage(
            folder.logo, folder.title, Modifier.align(Alignment.Center).fillMaxWidth(0.62f).aspectRatio(16f / 6f),
            contentScale = androidx.compose.ui.layout.ContentScale.Fit,
        )
        folder.cover == null -> LsText(
            folder.title, Modifier.align(Alignment.Center).padding(16.dp),
            style = type.cardTitle.copy(fontFamily = type.title, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp), maxLines = 3, align = TextAlign.Center,
        )
        !brand -> LsText(
            folder.title, Modifier.align(Alignment.BottomStart).padding(horizontal = 16.dp, vertical = 14.dp),
            style = type.cardTitle.copy(fontFamily = type.title, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp), maxLines = 2,
        )
    }
}

/** GIF de la tuile active : chargé 150 ms après, posé en fondu, retiré dès que la tuile n'est plus active. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.TileGif(url: String, active: Boolean) {
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    if (metrics.isTv || perf.reducedMotion || !active) return
    val discovery = LocalAppGraph.current.discovery
    var bytes by remember(url) { mutableStateOf<ByteArray?>(null) }
    var shown by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url) {
        delay(GIF_DELAY_MS)
        bytes = discovery.artBytes(url)
    }
    val alpha by animateFloatAsState(if (shown) 1f else 0f, tween(GIF_FADE_MS), label = "ctGif")
    bytes?.let { LsAnimatedImage(it, Modifier.matchParentSize().graphicsLayer { this.alpha = alpha }) { shown = true } }
}

/** « Toutes les collections » en fin de rangée (`.ct-all`). */
@Composable
fun AllCollectionsTile(label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    FocusableCard(onClick, modifier, grow = CT_GROW, contentDescription = label) {
        Column(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(14.dp).background(colors.surface).border(2.dp, colors.line3, shape).padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        ) {
            LsText(label, style = type.cardTitle.copy(fontFamily = type.title, fontWeight = FontWeight.ExtraBold, fontSize = 20.sp), maxLines = 2, align = TextAlign.Center)
            LsText("→", style = type.cardTitle.copy(fontSize = 28.sp), color = colors.accent, maxLines = 1)
        }
    }
}

/**
 * Tuile d'un service de streaming (`.svc` de services.ts) : aplat de sa couleur voilé en diagonale, logo TMDB 88 dp
 * arrondi et ombré (60 sur téléphone), ou son nom ; liseré blanc pour les marques noires (`svc-outline`) ; agrandie à
 * 1,05 au survol / focus. [width] nul : toute la largeur (grille des services).
 */
@Composable
fun ServiceTile(s: StreamingService, onClick: () -> Unit, modifier: Modifier = Modifier, width: Dp? = null, gridHeight: Boolean = false) {
    val colors = LocalLsColors.current
    val d = serviceTileDims(LocalLsMetrics.current.isMobile, gridHeight)
    val shape = RoundedCornerShape(d.radius)
    val sized = if (width == null && gridHeight) modifier.fillMaxWidth() else modifier.width(width ?: d.width)
    FocusableCard(onClick, sized, grow = SVC_GROW, contentDescription = s.name) {
        Box(
            Modifier.fillMaxWidth().height(d.height).cardMedia(d.radius).background(hexColor(s.color))
                .background(Brush.linearGradient(listOf(colors.ink.copy(alpha = 0.12f), colors.shade.copy(alpha = 0.18f))))
                .then(if (s.outline) Modifier.border(2.dp, colors.textHi, shape) else Modifier),
            contentAlignment = Alignment.Center,
        ) { ServiceTileFace(s, d) }
    }
}

/** Mesures d'une tuile de service : téléphone (grille 90, rangée 101) ou bureau / TV (146). */
internal data class ServiceTileDims(val width: Dp, val height: Dp, val radius: Dp, val logo: Dp, val logoRadius: Dp)

internal fun serviceTileDims(mobile: Boolean, gridHeight: Boolean): ServiceTileDims = when {
    !mobile -> ServiceTileDims(260.dp, 146.dp, 14.dp, 88.dp, 18.dp)
    gridHeight -> ServiceTileDims(180.dp, 90.dp, 12.dp, 60.dp, 14.dp)
    else -> ServiceTileDims(180.dp, 101.dp, 12.dp, 60.dp, 14.dp)
}

/** Logo TMDB arrondi et ombré, ou le nom du service. */
@Composable
private fun ServiceTileFace(s: StreamingService, d: ServiceTileDims) {
    val logo = s.logoUrl
    if (logo != null) {
        val r = RoundedCornerShape(d.logoRadius)
        LsImage(logo, null, Modifier.size(d.logo).shadow(11.dp, r).clip(r))
    } else {
        val type = LocalLsType.current
        LsText(s.name, style = type.cardTitle.copy(fontFamily = type.title, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp), color = LocalLsColors.current.textHi, maxLines = 1)
    }
}
