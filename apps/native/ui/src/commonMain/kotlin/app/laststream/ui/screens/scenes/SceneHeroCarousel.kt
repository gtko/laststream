package app.laststream.ui.screens.scenes

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SceneDef
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey
import kotlinx.coroutines.delay

private const val HERO_SLIDE_MS = 8000L

/**
 * Carrousel plein cadre des 10 scènes du jour (aligné sur web `ui/scenes.ts` : `.sc-car` / `.sc-slide`).
 * Affiche le photogramme 16:9 assombri, la réplique en grand, les actions, les 10 vignettes numérotées et le défilement
 * automatique toutes les 8 s avec pause/reprise.
 */
@Composable
fun SceneHeroCarousel(
    daily: List<SceneDef>,
    watchLaterIds: Set<String>,
    overlayActive: Boolean,
    memory: FocusMemory,
    onWatchScene: (Int) -> Unit,
    onPlayFilmFromHere: (SceneDef) -> Unit,
    onToggleWatchLater: (TitleSummary) -> Unit,
    onOpenInfo: (SceneDef) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (daily.isEmpty()) return
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val perf = LocalLsPerf.current
    var index by remember(daily) { mutableIntStateOf(0) }
    var paused by remember { mutableStateOf(perf.reducedMotion) }
    val hoverSource = remember { MutableInteractionSource() }
    val hovered by hoverSource.collectIsHoveredAsState()
    val safeIndex = index.coerceIn(0, daily.lastIndex)
    val current = daily[safeIndex]
    val media = rememberSceneMedia(current)
    val progress = rememberHeroProgress(safeIndex, paused || hovered || overlayActive, daily.size) {
        index = (safeIndex + 1) % daily.size
    }
    val jumpTo: (Int) -> Unit = { target -> index = ((target % daily.size) + daily.size) % daily.size }
    val heroHeight = if (metrics.isMobile) 440.dp else if (metrics.isTv) 560.dp else 540.dp

    // Même cadre que la une de l'accueil ; hors TV, il commence sous la barre du haut.
    val frame = Modifier
        .padding(start = if (metrics.isTv) 0.dp else metrics.frameInset, end = metrics.frameInset, top = if (metrics.isTv) metrics.frameInset else metrics.topbarHeight)
        .clip(RoundedCornerShape(metrics.frameRadius))
    Box(modifier.fillMaxWidth().then(frame).height(heroHeight).hoverable(hoverSource).background(colors.surface)) {
        HeroBackdrop(media?.backdropUrl, perf.reducedMotion)
        HeroScrim(colors.bg)
        Column(Modifier.fillMaxSize().padding(bottom = 16.dp), verticalArrangement = Arrangement.Bottom) {
            HeroSlideCopy(
                scene = current,
                media = media,
                index = safeIndex,
                total = daily.size,
                isLater = media?.film?.title?.id in watchLaterIds,
                memory = memory,
                onWatchScene = { onWatchScene(safeIndex) },
                onPlayFilmFromHere = { onPlayFilmFromHere(current) },
                onToggleWatchLater = { media?.film?.title?.let(onToggleWatchLater) },
                onOpenInfo = { onOpenInfo(current) },
            )
            HeroBottomStrip(
                daily = daily,
                currentIndex = safeIndex,
                progress = progress,
                paused = paused,
                onSelect = jumpTo,
                onPrev = { jumpTo(safeIndex - 1) },
                onNext = { jumpTo(safeIndex + 1) },
                onTogglePause = { paused = !paused },
            )
        }
    }
}

@Composable
private fun rememberHeroProgress(index: Int, stopped: Boolean, total: Int, onAdvance: () -> Unit): Float {
    LaunchedEffect(index, stopped, total) {
        if (stopped || total <= 1) return@LaunchedEffect
        delay(HERO_SLIDE_MS)
        onAdvance()
    }
    return if (stopped) 0.35f else 1f
}

@Composable
private fun HeroBackdrop(url: String?, reducedMotion: Boolean) {
    Crossfade(
        targetState = url,
        animationSpec = tween(if (reducedMotion) 0 else 450),
        label = "sceneHeroBg",
    ) { target ->
        LsImage(
            url = target,
            contentDescription = null,
            modifier = Modifier.fillMaxSize(),
            contentScale = ContentScale.Crop,
            alignment = BiasAlignment(0f, -0.4f),
        )
    }
}

@Composable
private fun HeroScrim(bg: Color) {
    Box(
        Modifier.fillMaxSize().background(
            Brush.horizontalGradient(
                0f to bg.copy(alpha = 0.92f),
                0.45f to bg.copy(alpha = 0.58f),
                0.76f to Color.Transparent,
            ),
        ),
    )
    Box(
        Modifier.fillMaxSize().background(
            Brush.verticalGradient(
                0f to bg.copy(alpha = 0.55f),
                0.24f to Color.Transparent,
                0.55f to bg.copy(alpha = 0.45f),
                1f to bg,
            ),
        ),
    )
}

@Composable
private fun HeroSlideCopy(
    scene: SceneDef,
    media: ResolvedSceneMedia?,
    index: Int,
    total: Int,
    isLater: Boolean,
    memory: FocusMemory,
    onWatchScene: () -> Unit,
    onPlayFilmFromHere: () -> Unit,
    onToggleWatchLater: () -> Unit,
    onOpenInfo: () -> Unit,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val eyebrow = sceneTx(
        "SCÈNES CULTES · SCÈNE DU JOUR ${index + 1} SUR $total",
        "ICONIC SCENES · SCENE OF THE DAY ${index + 1} OF $total",
    )
    val quoteSize = if (metrics.isMobile) 24.sp else 42.sp
    val quoteLine = if (metrics.isMobile) 30.sp else 46.sp
    val meta = "${sceneFilmTitle(scene, media)} · ${sceneFilmYear(scene, media)}"

    Column(
        Modifier.padding(horizontal = metrics.gutter).widthIn(max = 820.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(eyebrow, style = type.eyebrow.copy(fontWeight = FontWeight.ExtraBold), color = colors.accent, uppercase = true)
        LsText(
            sceneQuote(scene, Strings.current.code),
            style = type.heroTitle.copy(fontSize = quoteSize, lineHeight = quoteLine, fontWeight = FontWeight.ExtraBold),
            color = colors.onMedia,
            maxLines = 3,
        )
        LsText(meta, style = type.body15.copy(fontWeight = FontWeight.SemiBold), color = colors.onMedia.copy(alpha = 0.82f), maxLines = 1)
        HeroActionButtons(scene, isLater, memory, onWatchScene, onPlayFilmFromHere, onToggleWatchLater, onOpenInfo)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroActionButtons(
    scene: SceneDef,
    isLater: Boolean,
    memory: FocusMemory,
    onWatchScene: () -> Unit,
    onPlayFilmFromHere: () -> Unit,
    onToggleWatchLater: () -> Unit,
    onOpenInfo: () -> Unit,
) {
    FlowRow(
        Modifier.padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsButton(
            text = sceneTx("Voir la scène", "Watch scene"),
            onClick = onWatchScene,
            icon = LsIcons.Play,
            modifier = Modifier.focusKey(memory, "scene:daily:${scene.id}"),
        )
        LsButton(
            text = sceneTx("Regarder le film depuis ici", "Watch movie from here"),
            onClick = onPlayFilmFromHere,
            kind = LsButtonKind.Ghost,
        )
        LsRoundButton(
            icon = if (isLater) LsIcons.Check else LsIcons.Clock,
            onClick = onToggleWatchLater,
            contentDescription = sceneTx("À voir plus tard", "Watch later"),
            selected = isLater,
        )
        LsRoundButton(
            icon = LsIcons.Info,
            onClick = onOpenInfo,
            contentDescription = sceneTx("Plus d’infos", "More info"),
        )
    }
}

@Composable
private fun HeroBottomStrip(
    daily: List<SceneDef>,
    currentIndex: Int,
    progress: Float,
    paused: Boolean,
    onSelect: (Int) -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onTogglePause: () -> Unit,
) {
    val metrics = LocalLsMetrics.current
    Row(
        Modifier.fillMaxWidth().padding(top = 24.dp, start = metrics.gutter, end = metrics.gutter),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        LazyRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(vertical = 4.dp),
        ) {
            itemsIndexed(daily, key = { _, s -> s.id }) { i, scene ->
                HeroThumbChip(scene, i + 1, i == currentIndex, if (i == currentIndex) progress else 0f) { onSelect(i) }
            }
        }
        if (!LocalLsMetrics.current.isTv) HeroAdvanceControls(currentIndex, daily.size, paused, onPrev, onNext, onTogglePause)
    }
}

@Composable
private fun HeroAdvanceControls(
    currentIndex: Int,
    total: Int,
    paused: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onTogglePause: () -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val pauseLabel = if (paused) {
        sceneTx("Reprendre le défilement", "Resume")
    } else {
        sceneTx("Mettre le défilement en pause", "Pause")
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsRoundButton(
            icon = LsIcons.Chev,
            onClick = onPrev,
            contentDescription = sceneTx("Scène précédente", "Previous scene"),
            size = 40.dp,
            modifier = Modifier.graphicsLayer { scaleX = -1f },
        )
        LsText("${currentIndex + 1} / $total", style = type.bodySmall.copy(fontWeight = FontWeight.Bold), color = colors.onMedia)
        LsRoundButton(
            icon = if (paused) LsIcons.Play else LsIcons.Pause,
            onClick = onTogglePause,
            contentDescription = pauseLabel,
            size = 40.dp,
        )
        LsRoundButton(
            icon = LsIcons.Chev,
            onClick = onNext,
            contentDescription = sceneTx("Scène suivante", "Next scene"),
            size = 40.dp,
        )
    }
}

@Composable
private fun HeroThumbChip(scene: SceneDef, number: Int, active: Boolean, progress: Float, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val media = rememberSceneMedia(scene)
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier
            .width(104.dp)
            .aspectRatio(16f / 9f)
            .graphicsLayer { alpha = if (active) 1f else 0.7f }
            .clip(shape)
            .background(colors.surface2)
            .border(if (active) 2.5.dp else 1.dp, if (active) colors.onMedia else colors.line, shape)
            .navLeaf()
            .clickable(onClick = onClick),
    ) {
        LsImage(media?.backdropUrl, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(0.25f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.78f)),
            ),
        )
        LsText(
            number.toString(),
            Modifier.align(Alignment.BottomStart).padding(start = 7.dp, bottom = 5.dp),
            style = type.body15.copy(fontWeight = FontWeight.ExtraBold),
            color = colors.onMedia,
        )
        if (active) {
            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(colors.onMedia.copy(alpha = 0.28f))) {
                Box(Modifier.fillMaxHeight().fillMaxWidth(progress.coerceIn(0f, 1f)).background(colors.accent))
            }
        }
    }
}
