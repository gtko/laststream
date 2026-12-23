package app.laststream.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey

private const val HOME_CHANNELS_MAX = 12
private val YoutubeRed = Color(0xFFFF0000)
private val TwitchPurple = Color(0xFF9146FF)
private val LiveRed = Color(0xFFD91E25)

/** Élément affiché dans la rangée « Mes chaînes » de l'accueil : live Twitch, vidéo YouTube ou chaîne suivie. */
sealed interface HomeChannelItem {
    val key: String

    data class Live(val live: FeedLive) : HomeChannelItem {
        override val key: String get() = "live:${live.login}"
    }

    data class Video(val video: FeedVideo) : HomeChannelItem {
        override val key: String get() = "yt:${video.id}"
    }

    data class Channel(val channel: FollowedChannel) : HomeChannelItem {
        override val key: String get() = "ch:${channel.p}:${channel.id}"
    }
}

/**
 * Construit la rangée « Mes chaînes » de l'accueil : lives en direct d'abord, puis vidéos YouTube des chaînes suivies ;
 * si le flux est vide ou indisponible, montre les chaînes suivies elles-mêmes pour ouvrir l'espace Streaming.
 */
fun homeChannelItems(
    channels: List<FollowedChannel>,
    feed: StreamFeed,
    maxItems: Int = HOME_CHANNELS_MAX,
): List<HomeChannelItem> {
    if (channels.isEmpty() && feed.videos.isEmpty() && feed.lives.isEmpty()) return emptyList()
    val media = feed.lives.map(HomeChannelItem::Live) + feed.videos.map(HomeChannelItem::Video)
    val chosen = if (media.isNotEmpty()) media else channels.map(HomeChannelItem::Channel)
    return chosen.take(maxItems.coerceAtLeast(0))
}

/**
 * Rangée « Mes chaînes » (YouTube / Twitch) sur l'accueil : chargée en arrière-plan depuis `graph.streaming`,
 * silencieuse si désactivée, vide, en mode enfant ou en panne.
 */
@Composable
fun HomeChannelsRow(kid: Boolean, memory: FocusMemory, modifier: Modifier = Modifier) {
    if (kid) return
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val uri = LocalUriHandler.current
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    val enabled by graph.streaming.enabled.collectAsState()
    val channels by graph.streaming.channels.collectAsState()
    var feed by remember { mutableStateOf(StreamFeed()) }
    LaunchedEffect(Unit) { runCatching { graph.streaming.refresh() } }
    LaunchedEffect(enabled, channels) {
        feed = if (enabled && channels.isNotEmpty()) runCatching { graph.streaming.feed() }.getOrDefault(StreamFeed()) else StreamFeed()
    }
    val items = remember(channels, feed) { homeChannelItems(channels, feed) }
    if (!enabled || items.isEmpty()) return
    val openUrl: (String) -> Unit = { url -> runCatching { uri.openUri(url) }.onFailure { nav.go(Route.Streaming) } }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = metrics.gutter),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LsText(t.myChannels, Modifier.weight(1f), style = LocalLsType.current.rowTitle, maxLines = 1)
            LsButton(t.streaming, { nav.go(Route.Streaming) }, Modifier.focusKey(memory, "home:ch:all"), kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        ContentRow(items, key = { it.key }) { _, item ->
            val mod = Modifier.focusKey(memory, "home:${item.key}")
            when (item) {
                is HomeChannelItem.Video -> HomeYoutubeCard(item.video, { openUrl(StreamingRules.youtubeUrl(item.video.id)) }, mod)
                is HomeChannelItem.Live -> HomeTwitchCard(item.live, { openUrl(StreamingRules.twitchUrl(item.live.login)) }, mod)
                is HomeChannelItem.Channel -> HomeFollowedChannelCard(item.channel, { nav.go(Route.Streaming) }, mod)
            }
        }
    }
}

@Composable
private fun HomeYoutubeCard(v: FeedVideo, onOpen: () -> Unit, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard(onOpen, modifier.width(280.dp), grow = 1.04f, contentDescription = "${v.title} · ${v.channel}") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(12.dp).background(colors.surface)) {
                LsImage(v.thumb, v.title, Modifier.matchParentSize(), fallback = { CardFallbackTitle(v.title) })
                ChannelBadge("YouTube", YoutubeRed, Color.White, Modifier.align(Alignment.BottomEnd).padding(8.dp))
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText(v.title, style = type.body15.copy(fontWeight = FontWeight.Bold), maxLines = 2)
                LsText(v.channel, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
        }
    }
}

@Composable
private fun HomeTwitchCard(l: FeedLive, onOpen: () -> Unit, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = TvStrings.current
    val title = l.title.ifBlank { l.channel }
    val sub = if (l.game.isBlank()) l.channel else "${l.channel} · ${l.game}"
    FocusableCard(onOpen, modifier.width(300.dp), grow = 1.04f, contentDescription = "$title · ${l.channel}") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(12.dp).background(colors.surface)) {
                LsImage(l.thumb, title, Modifier.matchParentSize(), fallback = { CardFallbackTitle(title) })
                ChannelBadge(t.liveBadge, LiveRed, Color.White, Modifier.align(Alignment.TopStart).padding(8.dp))
                ChannelBadge("Twitch", TwitchPurple, Color.White, Modifier.align(Alignment.BottomEnd).padding(8.dp))
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText(title, style = type.body15.copy(fontWeight = FontWeight.Bold), maxLines = 2)
                LsText(sub, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
        }
    }
}

@Composable
private fun HomeFollowedChannelCard(ch: FollowedChannel, onOpen: () -> Unit, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val isTwitch = ch.p == StreamPlatform.TWITCH
    val badgeBg = if (isTwitch) TwitchPurple else YoutubeRed
    val platform = if (isTwitch) "Twitch" else "YouTube"
    FocusableCard(onOpen, modifier.width(164.dp), grow = 1.05f, contentDescription = "${ch.n} · $platform") {
        Column(
            Modifier.fillMaxWidth().cardMedia(14.dp).background(if (active) colors.surface2 else colors.surface)
                .border(1.dp, colors.line, RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(56.dp).clip(CircleShape).background(badgeBg.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) {
                LsText(ch.n.trim().take(1).uppercase().ifEmpty { "?" }, style = type.rowTitle.copy(fontSize = 20.sp), color = colors.textHi, maxLines = 1)
            }
            LsText(ch.n, style = type.cardTitle, maxLines = 1, align = TextAlign.Center)
            ChannelBadge(platform, badgeBg, Color.White)
        }
    }
}

@Composable
private fun ChannelBadge(text: String, bg: Color, fg: Color, modifier: Modifier = Modifier) {
    Box(modifier.clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 8.dp, vertical = 3.dp)) {
        LsText(text, style = LocalLsType.current.tileOverlay.copy(fontWeight = FontWeight.Bold), color = fg, maxLines = 1)
    }
}
