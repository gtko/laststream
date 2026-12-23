package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring

/** Rouge des lives (`.ch-badge.is-live`, `#d91e25`). */
internal val LiveRed = Color(0xFFD91E25)

/** Pastille posée sur une miniature (`.ch-badge`). */
@Composable
internal fun ThumbBadge(text: String, modifier: Modifier = Modifier, bg: Color = Color.Unspecified, fg: Color = Color.Unspecified) {
    val colors = LocalLsColors.current
    Box(modifier.clip(RoundedCornerShape(6.dp)).background(if (bg == Color.Unspecified) colors.shade.copy(alpha = 0.72f) else bg).padding(horizontal = 8.dp, vertical = 3.dp)) {
        LsText(text, style = LocalLsType.current.tileOverlay.copy(fontWeight = FontWeight.Bold), color = if (fg == Color.Unspecified) colors.textHi else fg, maxLines = 1)
    }
}

/** Bouton rond d'une carte vidéo (`.ch-later`, `.ch-seen` : 40 dp, fond sombre, plein quand actif). */
@Composable
private fun ThumbButton(icon: androidx.compose.ui.graphics.vector.ImageVector, on: Boolean, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val i = rememberLsInteraction()
    Box(
        modifier.size(40.dp).ring(LsRings.control(), 20.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(CircleShape).background(if (on) colors.accent else colors.shade.copy(alpha = 0.62f))
            .lsClickable(i, onClick, label = label),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(icon, tint = if (on) colors.onAccent else colors.textHi, size = 18.dp, contentDescription = label)
    }
}

/** Avatar rond d'une chaîne (`.ch-ava`) : image, sinon initiale sur couleur. */
@Composable
internal fun ChannelAvatar(name: String, url: String?, size: Dp = 32.dp, ring: Color = Color.Transparent) {
    val colors = LocalLsColors.current
    Box(
        Modifier.size(size).border(3.dp, ring, CircleShape).padding(if (ring == Color.Transparent) 0.dp else 4.dp).clip(CircleShape).background(colors.accent),
        contentAlignment = Alignment.Center,
    ) {
        LsText(name.trim().take(1).uppercase(), style = LocalLsType.current.button.copy(fontSize = (size.value * 0.34f).sp), color = colors.onAccent, maxLines = 1)
        if (url != null) LsImage(url, null, Modifier.matchParentSize())
    }
}

/** Miniature 16:9 d'une carte (`.ch-thumb`, arrondi 12). */
@Composable
private fun Thumb(url: String?, title: String, dim: Boolean, content: @Composable BoxScope.() -> Unit) {
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp)).background(LocalLsColors.current.surface)) {
        LsImage(url, title, Modifier.matchParentSize().graphicsLayer { alpha = if (dim) 0.55f else 1f }, fallback = { CardFallbackTitle(title) })
        content()
    }
}

/** Titre et ligne secondaire sous une miniature (`.ch-meta`). */
@Composable
private fun CardMeta(title: String, sub: String, avatar: (@Composable () -> Unit)? = null) {
    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        avatar?.invoke()
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(title, style = LocalLsType.current.body15.copy(fontWeight = FontWeight.Bold), maxLines = 2)
            LsText(sub, style = LocalLsType.current.cardMeta, color = LocalLsColors.current.dim, maxLines = 1)
        }
    }
}

/** État d'une vidéo pour sa carte. */
internal data class VideoMarks(val seen: Boolean, val later: Boolean, val fresh: Boolean)

/** Vu et « plus tard » au survol ou au doigt. */
@Composable
private fun VideoThumbButtons(marks: VideoMarks, onSeen: () -> Unit, onLater: () -> Unit, modifier: Modifier) {
    val t = TvStrings.current
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ThumbButton(LsIcons.Check, marks.seen, if (marks.seen) t.markUnseen else t.markSeen, onSeen)
        ThumbButton(LsIcons.Clock, marks.later, if (marks.later) t.removeLater else t.watchLater, onLater)
    }
}

/** Vue, gardée pour plus tard (en TV, où le petit bouton n'est pas affiché) ou nouvelle. */
@Composable
private fun VideoStateBadge(marks: VideoMarks, tv: Boolean, modifier: Modifier) {
    val t = TvStrings.current
    val colors = LocalLsColors.current
    when {
        marks.seen -> ThumbBadge("✓ " + t.seenBadge, modifier)
        tv && marks.later -> ThumbBadge(t.watchLater, modifier)
        marks.fresh -> ThumbBadge(t.newBadge, modifier, bg = colors.accent, fg = colors.onAccent)
    }
}

/**
 * Vidéo YouTube (`.ch-card`, 300 dp) : miniature (assombrie si vue), pastilles « NOUVEAU » / « VU » et « YouTube »,
 * boutons « Vu » et « À regarder plus tard », titre et « chaîne · il y a 3 h ».
 */
@Composable
internal fun VideoCard(
    v: FeedVideo,
    marks: VideoMarks,
    sub: String,
    onOpen: () -> Unit,
    onSeen: () -> Unit,
    onLater: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = 300.dp,
) {
    // Télécommande : OK maintenu garde la vidéo pour plus tard (les petits boutons sont pour la souris et le doigt).
    val tv = LocalLsMetrics.current.isTv
    Box(if (width == Dp.Unspecified) modifier.fillMaxWidth() else modifier.width(width)) {
        FocusableCard(onOpen, Modifier.fillMaxWidth(), grow = 1.03f, onLongClick = if (tv) onLater else null, contentDescription = v.title + " · " + v.channel) {
            Column {
                Thumb(v.thumb, v.title, marks.seen) {
                    VideoStateBadge(marks, tv, Modifier.align(Alignment.TopStart).padding(10.dp))
                    ThumbBadge("YouTube", Modifier.align(Alignment.BottomEnd).padding(10.dp))
                }
                CardMeta(v.title, sub)
            }
        }
        if (!tv) VideoThumbButtons(marks, onSeen, onLater, Modifier.align(Alignment.TopEnd).padding(8.dp))
    }
}

/** Live Twitch (`.ch-card.is-live`, 360 dp) : EN DIRECT, spectateurs, Twitch, avatar, titre et jeu. */
@Composable
internal fun LiveCard(l: FeedLive, onOpen: () -> Unit, modifier: Modifier = Modifier, width: Dp = 360.dp, avatarUrl: String? = null) {
    val t = TvStrings.current
    FocusableCard(onOpen, if (width == Dp.Unspecified) modifier.fillMaxWidth() else modifier.width(width), grow = 1.03f, contentDescription = t.isLive.replace("{name}", l.channel) + " · " + l.title) {
        Column {
            Thumb(l.thumb, l.title.ifBlank { l.channel }, false) {
                ThumbBadge(t.liveBadge, Modifier.align(Alignment.TopStart).padding(10.dp), bg = LiveRed)
                ThumbBadge(t.viewers.replace("{n}", countLabel(l.viewers)), Modifier.align(Alignment.BottomStart).padding(10.dp))
                ThumbBadge("Twitch", Modifier.align(Alignment.BottomEnd).padding(10.dp))
            }
            CardMeta(l.title.ifBlank { l.channel }, l.channel + if (l.game.isBlank()) "" else " · " + l.game) { ChannelAvatar(l.channel, avatarUrl) }
        }
    }
}

/** Carte 16:9 générique (prochaine diffusion, vidéo mise de côté) : miniature, pastille d'en-tête, titre, sous-titre. */
@Composable
internal fun SimpleVideoCard(title: String, sub: String, thumb: String?, badge: String?, onOpen: () -> Unit, modifier: Modifier = Modifier, width: Dp = 300.dp) {
    val colors = LocalLsColors.current
    FocusableCard(onOpen, if (width == Dp.Unspecified) modifier.fillMaxWidth() else modifier.width(width), grow = 1.03f, contentDescription = "$title · $sub") {
        Column {
            Thumb(thumb, title, false) {
                if (badge != null) ThumbBadge(badge, Modifier.align(Alignment.TopStart).padding(10.dp), bg = colors.accent, fg = colors.onAccent)
            }
            CardMeta(title, sub)
        }
    }
}
