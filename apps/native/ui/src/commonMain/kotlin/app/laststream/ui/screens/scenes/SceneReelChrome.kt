package app.laststream.ui.screens.scenes

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SceneDef
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText

@Composable
internal fun ReelTopChrome(
    index: Int,
    total: Int,
    label: String,
    activeProgress: Float,
    muted: Boolean,
    paused: Boolean,
    closeFocus: FocusRequester,
    onToggleMute: () -> Unit,
    onTogglePause: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val kicker = sceneTx("Scène ${index + 1} sur $total · $label", "Scene ${index + 1} of $total · $label")

    Column(
        modifier.fillMaxWidth().padding(horizontal = metrics.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ReelSegmentsBar(index, total, activeProgress)
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsText(kicker, style = type.bodySmall.copy(fontWeight = FontWeight.Bold), color = colors.onMedia, maxLines = 1)
            ReelTopControls(muted, paused, closeFocus, onToggleMute, onTogglePause, onClose)
        }
    }
}

@Composable
private fun ReelSegmentsBar(index: Int, total: Int, activeProgress: Float) {
    val colors = LocalLsColors.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        for (i in 0 until total) {
            val fill = when {
                i < index -> 1f
                i == index -> activeProgress.coerceIn(0f, 1f)
                else -> 0f
            }
            Box(
                Modifier
                    .weight(1f)
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(colors.onMedia.copy(alpha = 0.28f)),
            ) {
                if (fill > 0f) Box(Modifier.fillMaxHeight().fillMaxWidth(fill).background(colors.onMedia))
            }
        }
    }
}

@Composable
private fun ReelTopControls(
    muted: Boolean,
    paused: Boolean,
    closeFocus: FocusRequester,
    onToggleMute: () -> Unit,
    onTogglePause: () -> Unit,
    onClose: () -> Unit,
) {
    val muteLabel = if (muted) sceneTx("Activer le son", "Unmute") else sceneTx("Couper le son", "Mute")
    val pauseLabel = if (paused) sceneTx("Reprendre", "Resume") else sceneTx("Pause", "Pause")
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        LsRoundButton(if (muted) LsIcons.Mute else LsIcons.Sound, onToggleMute, muteLabel, size = 44.dp)
        LsRoundButton(if (paused) LsIcons.Play else LsIcons.Pause, onTogglePause, pauseLabel, size = 44.dp)
        LsRoundButton(LsIcons.Close, onClose, sceneTx("Quitter", "Close"), size = 44.dp, focusRequester = closeFocus)
    }
}

@Composable
internal fun ReelSideArrows(onPrev: () -> Unit, onNext: () -> Unit) {
    Box(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
        LsRoundButton(
            icon = LsIcons.Chev,
            onClick = onPrev,
            contentDescription = sceneTx("Scène précédente", "Previous scene"),
            size = 44.dp,
            modifier = Modifier.align(Alignment.CenterStart).graphicsLayer { scaleX = -1f },
        )
        LsRoundButton(
            icon = LsIcons.Chev,
            onClick = onNext,
            contentDescription = sceneTx("Scène suivante", "Next scene"),
            size = 44.dp,
            modifier = Modifier.align(Alignment.CenterEnd),
        )
    }
}

@Composable
internal fun ReelCenterQuote(quote: String, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val size = if (metrics.isMobile) 22.sp else 36.sp
    LsText(
        quote,
        modifier = modifier.widthIn(max = 820.dp),
        style = type.heroTitle.copy(fontSize = size, lineHeight = size * 1.18f, fontWeight = FontWeight.ExtraBold),
        color = colors.onMedia,
        align = TextAlign.Center,
        maxLines = 4,
    )
}

@Composable
internal fun ReelBottomBar(
    scene: SceneDef,
    media: ResolvedSceneMedia?,
    nextScene: SceneDef?,
    nextMedia: ResolvedSceneMedia?,
    isLater: Boolean,
    canStep: Boolean,
    onPlayFilmFromHere: () -> Unit,
    onToggleWatchLater: () -> Unit,
    onOpenDialog: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val title = sceneFilmTitle(scene, media)
    val year = sceneFilmYear(scene, media).toString()

    Row(
        modifier.fillMaxWidth().padding(horizontal = metrics.gutter, vertical = 28.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom,
    ) {
        Column(Modifier.weight(1f, fill = false).padding(end = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(title, style = type.sectionTitle.copy(fontSize = 26.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia, maxLines = 1)
            LsText(year, style = type.body15.copy(fontWeight = FontWeight.SemiBold), color = colors.onMedia.copy(alpha = 0.8f), maxLines = 1)
            ReelBottomActions(isLater, canStep, onPlayFilmFromHere, onToggleWatchLater, onOpenDialog, onPrev, onNext)
        }
        if (nextScene != null && !metrics.isMobile) {
            ReelNextCard(nextScene, nextMedia, onNext)
        }
    }
}

@Composable
private fun ReelBottomActions(
    isLater: Boolean,
    canStep: Boolean,
    onPlayFilmFromHere: () -> Unit,
    onToggleWatchLater: () -> Unit,
    onOpenDialog: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
) {
    Row(
        Modifier.padding(top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsButton(sceneTx("Voir le film depuis ici", "Watch movie from here"), onPlayFilmFromHere, icon = LsIcons.Play)
        LsRoundButton(
            icon = if (isLater) LsIcons.Check else LsIcons.Clock,
            onClick = onToggleWatchLater,
            contentDescription = sceneTx("À voir plus tard", "Watch later"),
            size = 44.dp,
            selected = isLater,
        )
        LsRoundButton(LsIcons.Info, onOpenDialog, sceneTx("Plus d’infos", "Scene details"), size = 44.dp)
        if (canStep) {
            LsRoundButton(
                icon = LsIcons.Chev,
                onClick = onPrev,
                contentDescription = sceneTx("Précédente", "Previous"),
                size = 40.dp,
                modifier = Modifier.graphicsLayer { scaleX = -1f },
            )
            LsRoundButton(LsIcons.Chev, onNext, sceneTx("Suivante", "Next"), size = 40.dp)
        }
    }
}

@Composable
private fun ReelNextCard(scene: SceneDef, media: ResolvedSceneMedia?, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val ready = media != null
    val status = if (ready) {
        sceneTx("ENSUITE · PRÊTE", "NEXT · READY")
    } else {
        sceneTx("ENSUITE · EN PRÉPARATION", "NEXT · PREPARING")
    }
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .width(340.dp)
            .clip(shape)
            .background(colors.surface.copy(alpha = 0.88f))
            .border(1.dp, colors.line, shape)
            .navLeaf()
            .clickable(onClick = onClick)
            .padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsImage(
            url = media?.backdropUrl,
            contentDescription = null,
            modifier = Modifier.width(112.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(8.dp)),
            contentScale = ContentScale.Crop,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LsText(
                status,
                style = type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold),
                color = if (ready) colors.accent else colors.muted,
                maxLines = 1,
            )
            LsText(sceneQuote(scene, Strings.current.code), style = type.bodySmall.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2)
            LsText("${sceneFilmTitle(scene, media)} · ${sceneFilmYear(scene, media)}", style = type.cardMeta, color = colors.muted, maxLines = 1)
        }
    }
}
