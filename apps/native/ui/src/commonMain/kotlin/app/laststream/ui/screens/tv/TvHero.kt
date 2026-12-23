package app.laststream.ui.screens.tv

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.NowOnChannel
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvTime
import app.laststream.player.LoadOptions
import app.laststream.player.VideoSurface
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.screens.player.LocalPlayerEngineFactory

/** Couleur du surtitre de la une (`.tvh-kicker`, `#ff8a6b`). */
private val Kicker = Color(0xFFFF8A6B)

/**
 * À la une en ce moment (`.tvh-hero`) : visuel 16:9 à gauche (l'image du programme, puis le direct qui tourne, muet,
 * par-dessus : `tvLivePreview.ts`), infos à droite ; empilés sur téléphone.
 */
@Composable
internal fun TvHero(h: NowOnChannel, now: Long, onWatch: () -> Unit, onGuide: () -> Unit, focus: FocusRequester, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(22.dp)
    val m = modifier.padding(horizontal = if (metrics.isMobile) 16.dp else metrics.gutter).fillMaxWidth().clip(shape)
        .background(colors.surface).border(1.dp, colors.line2, shape)
    if (metrics.isMobile) {
        Column(m) {
            HeroMedia(h, Modifier.fillMaxWidth())
            HeroBody(h, now, onWatch, onGuide, focus, Modifier.padding(start = 20.dp, end = 20.dp, top = 22.dp, bottom = 24.dp))
        }
    } else {
        Row(m, verticalAlignment = Alignment.CenterVertically) {
            HeroMedia(h, Modifier.weight(1.3f))
            HeroBody(h, now, onWatch, onGuide, focus, Modifier.weight(1f).padding(horizontal = 36.dp, vertical = 32.dp))
        }
    }
}

@Composable
private fun HeroMedia(h: NowOnChannel, modifier: Modifier) {
    val colors = LocalLsColors.current
    Box(modifier.aspectRatio(16f / 9f).mediaBackdrop()) {
        ProgramMedia(h.current.icon, h.channel, h.current.title)
        if (!LocalLsPerf.current.lite) LivePreview(h)
        LiveBadge(TvStrings.current.live, Modifier.align(Alignment.TopStart).padding(18.dp))
        Box(Modifier.align(Alignment.TopEnd).padding(16.dp).clip(RoundedCornerShape(10.dp)).background(colors.bg.copy(alpha = 0.75f)).padding(horizontal = 10.dp, vertical = 6.dp)) {
            ChannelMark(h.channel)
        }
    }
}

/** Direct de la chaîne à la une, muet, en fondu par-dessus l'image dès la première image (aucun relais : mêmes flux). */
@Composable
private fun LivePreview(h: NowOnChannel) {
    val factory = LocalPlayerEngineFactory.current
    val url = h.channel.streams.firstOrNull()?.url ?: return
    val engine = remember(h.channel.id) { factory() }
    val state by engine.state.collectAsState()
    LaunchedEffect(engine, url) {
        engine.setMuted(true)
        engine.load(url, LoadOptions(lowEnd = true))
    }
    DisposableEffect(engine) {
        onDispose {
            engine.stop()
            engine.release()
        }
    }
    val alpha by animateFloatAsState(if (state.started) 1f else 0f, label = "livePreview")
    VideoSurface(engine, Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha })
    if (!state.started) {
        Box(Modifier.fillMaxSize().graphicsLayer { this.alpha = 1f - alpha }) {
            ProgramMedia(h.current.icon, h.channel, h.current.title)
        }
    }
}

@Composable
private fun HeroBody(h: NowOnChannel, now: Long, onWatch: () -> Unit, onGuide: () -> Unit, focus: FocusRequester, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val off = utcOffsetMinutes(now * 1000)
    val p = h.current
    val dur = ((p.stop - p.start) / 60).toInt()
    val durText = if (dur >= 60) "${dur / 60} h ${(dur % 60).toString().padStart(2, '0')}" else "$dur min"
    val meta = listOf(p.category, durText, TvTime.hhmm(p.start, off) + " – " + TvTime.hhmm(p.stop, off)).filter { it.isNotBlank() }.joinToString(" · ")
    val next = fill(t.endsAt, "stop" to TvTime.hhmm(p.stop, off)) + (h.next?.let { " · " + fill(t.next, "title" to it.title) } ?: "")
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(t.featuredNow, style = type.eyebrow.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em), color = Kicker, uppercase = true, maxLines = 1)
        LsText(p.title, style = type.pageTitle.copy(fontSize = if (LocalLsMetrics.current.isMobile) 26.sp else 36.sp, lineHeight = 1.08.em), maxLines = 3)
        LsText(meta, style = type.body15, color = colors.muted, maxLines = 1)
        LsProgressBar(TvGuideRules.progress(p.start, p.stop, now), height = 5.dp, rounded = true, track = colors.ink.copy(alpha = 0.14f))
        LsText(next, style = type.bodySmall.copy(fontSize = 14.sp), color = colors.dim, maxLines = 1)
        if (p.desc.isNotBlank()) LsText(p.desc, style = type.bodySmall.copy(fontSize = 14.sp), color = colors.soft, maxLines = 3)
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(t.watchLive, onWatch, icon = LsIcons.Play, size = LsButtonSize.Pill, focusRequester = focus)
            LsButton(t.guide, onGuide, kind = LsButtonKind.Ghost, size = LsButtonSize.Pill)
        }
    }
}
