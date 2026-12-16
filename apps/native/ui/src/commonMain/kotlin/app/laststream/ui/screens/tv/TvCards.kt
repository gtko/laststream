package app.laststream.ui.screens.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvTime
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings
import app.laststream.ui.screens.detail.utcOffsetMinutes

/**
 * Carte d'un programme (`.card.tile-land.show-card.tonight-card` : « en ce moment » et soirée) : visuel 16:9, pastille
 * « En direct » et barre d'avancement si le programme passe, puis chaîne, horaire, titre et ligne de suite.
 */
@Composable
internal fun ProgramCard(
    ch: TvChannel,
    p: EpgProgram,
    sub: String,
    now: Long,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = Dp.Unspecified,
) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    val live = p.start <= now && now < p.stop
    val label = fill(t.liveOnName, "name" to ch.name, "title" to p.title)
    val sized = if (width == Dp.Unspecified) modifier.fillMaxWidth() else modifier.width(width)
    FocusableCard(onClick, sized, grow = metrics.landGrow, contentDescription = label) {
        Column {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(metrics.cardRadius)).mediaBackdrop()) {
                ProgramMedia(p.icon, ch, p.title)
                if (live) {
                    LiveBadge(t.live, Modifier.align(Alignment.TopEnd).padding(10.dp))
                    LsProgressBar(TvGuideRules.progress(p.start, p.stop, now), Modifier.align(Alignment.BottomStart).zIndex(5f))
                }
            }
            ProgramCaption(ch, p, sub, live, now)
        }
    }
}

@Composable
private fun ProgramCaption(ch: TvChannel, p: EpgProgram, sub: String, live: Boolean, now: Long) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val off = utcOffsetMinutes(now * 1000)
    Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChannelMark(ch, Modifier.weight(1f, fill = false))
            LsText(
                TvTime.hhmm(p.start, off) + " – " + TvTime.hhmm(p.stop, off),
                style = type.tileName.copy(fontSize = 16.sp), color = if (live) colors.accent else colors.text, maxLines = 1,
            )
        }
        LsText(p.title, style = type.tileName.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 2)
        if (sub.isNotBlank()) LsText(sub, style = type.tileOverlay, color = colors.dim, maxLines = 1)
    }
}

/**
 * Émission avec replay gratuit (`.tvh-replay`) : image paysage (fond TMDB, sinon affiche), pastille « Replay », logo du
 * service en bas à droite, titre et « Replay sur … ».
 */
@Composable
internal fun ReplayCard(show: TvShow, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val t = TvStrings.current
    val offer = show.replay ?: return
    val sub = fill(t.replayOn, "name" to offer.name)
    FocusableCard(onClick, modifier.width(metrics.landWidth), grow = metrics.landGrow, contentDescription = show.name + ", " + sub) {
        Column {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(metrics.cardRadius)).mediaBackdrop()) {
                LsImage(show.backdropUrl ?: show.posterUrl, show.name, Modifier.matchParentSize(), contentScale = if (show.backdropUrl != null) ContentScale.Crop else ContentScale.Fit, fallback = { CardFallbackTitle(show.name) })
                Box(Modifier.align(Alignment.TopStart).padding(10.dp).clip(RoundedCornerShape(999.dp)).background(colors.text).padding(horizontal = 10.dp, vertical = 4.dp)) {
                    LsText(t.replay, style = type.tileOverlay.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold), color = colors.bg, maxLines = 1)
                }
                if (offer.logoUrl != null) {
                    LsImage(
                        offer.logoUrl, offer.name,
                        Modifier.align(Alignment.BottomEnd).padding(10.dp).size(40.dp).clip(RoundedCornerShape(10.dp)).background(colors.bg.copy(alpha = 0.82f)).padding(4.dp),
                        contentScale = ContentScale.Fit,
                    )
                }
            }
            LsText(show.name, Modifier.padding(top = 10.dp), style = type.cardTitle, maxLines = 1)
            LsText(sub, Modifier.padding(top = 2.dp), style = type.cardMeta, color = colors.dim, maxLines = 1)
        }
    }
}

/** Pastille de zapping (`.tvh-chip`, 84 × 64 dp) : logo de la chaîne sur plaque claire, numéro en bas à droite. */
@Composable
internal fun ZapChip(ch: TvChannel, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val active = i.state.hoverVisible || i.state.ringVisible
    val shape = RoundedCornerShape(16.dp)
    Box(
        modifier.size(84.dp, 64.dp)
            .graphicsLayer { translationY = if (active) -2.dp.toPx() else 0f }
            .ring(LsRings.control(), 16.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(colors.surface).border(1.dp, if (active) colors.accent else colors.line2, shape)
            .lsClickable(i, onClick, label = fill(TvStrings.current.watchName, "name" to ch.name)),
        contentAlignment = Alignment.Center,
    ) {
        if (ch.logo != null) {
            LsImage(ch.logo, ch.name, Modifier.widthIn(max = 58.dp).heightIn(max = 30.dp).clip(RoundedCornerShape(6.dp)).background(colors.textHi).padding(horizontal = 6.dp, vertical = 3.dp), contentScale = ContentScale.Fit)
        } else {
            LsText(ch.name, Modifier.padding(horizontal = 6.dp), style = type.tileOverlay.copy(fontWeight = FontWeight.Bold), maxLines = 1)
        }
        ch.num?.let { LsText(it.toString(), Modifier.align(Alignment.BottomEnd).padding(end = 7.dp, bottom = 4.dp), style = type.tileOverlay.copy(fontSize = 11.sp), color = colors.muted, maxLines = 1) }
    }
}
