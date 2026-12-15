package app.laststream.ui.screens.streaming

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.screens.tv.SectionHeader
import app.laststream.ui.screens.tv.TvMessage
import app.laststream.ui.screens.tv.rememberMinuteTick

/** Onglet « Pour toi » (streaming.ts `renderForYou`). */
internal fun LazyListScope.forYouTab(state: StreamingState, channels: List<FollowedChannel>, actions: StreamingActions) {
    item(key = "foryou") { ForYouContent(state, channels, actions) }
}

@Composable
private fun ForYouContent(state: StreamingState, channels: List<FollowedChannel>, actions: StreamingActions) {
    val t = TvStrings.current
    val feed = state.feed
    var pick by rememberPick()
    Column(verticalArrangement = Arrangement.spacedBy(32.dp)) {
        StreamingHead(t.streaming, t.streamingLead)
        YourChannels(channels, feed?.lives.orEmpty().map { it.login }.toSet(), pick, { pick = if (pick == it) "" else it }, actions)
        if (feed == null) SkeletonRow() else ForYouRows(feed, state, channels.firstOrNull { it.id == pick }, actions)
    }
}

@Composable
private fun ForYouRows(feed: StreamFeed, state: StreamingState, picked: FollowedChannel?, actions: StreamingActions) {
    val t = TvStrings.current
    val now by rememberMinuteTick()
    val nowMs = now * 1000
    val lives = feed.lives.filter { picked == null || it.login == picked.id }
    val upcoming = state.upcoming.filter { picked == null || it.channelId == picked.id }
    val videos = StreamingRules.withoutUpcoming(feed.videos, state.upcoming).filter { picked == null || it.channelId == picked.id }
    LivesRow(lives, actions)
    UpcomingRow(upcoming, actions, nowMs)
    when {
        videos.isNotEmpty() -> ContentRow(videos, title = picked?.let { t.newVideosOf.replace("{name}", it.n) } ?: t.newVideos, key = { it.id }) { _, v ->
            MarkedVideoCard(v, actions, nowMs)
        }
        picked != null -> TvMessage(t.noNewVideoOf.replace("{name}", picked.n))
        lives.isEmpty() && upcoming.isEmpty() -> VoidPanel(t.nothingNew, t.nothingNewText, t.addChannels) { actions.goTab(StreamingTab.Channels) }
    }
    LaterRow(actions)
}

/** « Tes chaînes » : un avatar par chaîne suivie (anneau rouge si en direct) ; choisir une chaîne filtre les rangées. */
@Composable
private fun YourChannels(channels: List<FollowedChannel>, live: Set<String>, pick: String, onPick: (String) -> Unit, actions: StreamingActions) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SectionHeader(t.yourChannels, trailing = {
            LsButton(t.add, { actions.goTab(StreamingTab.Channels) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        })
        LazyRow(
            contentPadding = PaddingValues(horizontal = metrics.gutter, vertical = metrics.ringRoom),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(channels, key = { it.p + it.id }) { ch -> ChannelBubble(ch, ch.id in live, ch.id == pick) { onPick(ch.id) } }
        }
    }
}

@Composable
private fun ChannelBubble(ch: FollowedChannel, live: Boolean, picked: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val ring = when {
        live -> LiveRed
        picked -> colors.accent
        else -> Color.Transparent
    }
    val label = if (live) TvStrings.current.isLive.replace("{name}", ch.n) else TvStrings.current.videosOf.replace("{name}", ch.n)
    FocusableCard(onClick, Modifier.width(88.dp), grow = 1.06f, contentDescription = label) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ChannelAvatar(ch.n, null, size = 72.dp, ring = ring)
            LsText(ch.n, style = LocalLsType.current.cardMeta, color = if (picked) colors.textHi else colors.muted, maxLines = 1, align = TextAlign.Center)
        }
    }
}

/** Lives Twitch populaires en français, avec « Suivre » (`.st-popular`). */
@Composable
internal fun PopularLives(state: StreamingState, followed: List<FollowedChannel>, actions: StreamingActions) {
    LaunchedEffect(state) { state.loadPopular() }
    val list = state.popular
    if (list == null) {
        SkeletonRow()
        return
    }
    if (list.isEmpty()) return
    val known = followed.filter { it.p == StreamPlatform.TWITCH }.map { it.id }.toSet()
    ContentRow(list, title = TvStrings.current.liveInFrench, key = { it.id }) { _, hit -> HitCard(hit, hit.id in known, actions) }
}

/** Chaîne proposée : avatar, nom, description ; ouvrir la chaîne ; bouton Suivre / Suivie. */
@Composable
internal fun HitCard(hit: ChannelHit, following: Boolean, actions: StreamingActions) {
    val t = TvStrings.current
    val url = if (hit.platform == StreamPlatform.TWITCH) StreamingRules.twitchUrl(hit.id) else "https://www.youtube.com/channel/${hit.id}"
    Column(Modifier.width(200.dp), verticalArrangement = Arrangement.spacedBy(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        HitFace(hit) { actions.openUrl(url) }
        LsButton(
            if (following) t.following else t.follow,
            { actions.follow(FollowedChannel(hit.platform, hit.id, hit.name)) },
            kind = if (following) LsButtonKind.Ghost else LsButtonKind.Primary, size = LsButtonSize.Small, enabled = !following,
        )
    }
}

@Composable
private fun HitFace(hit: ChannelHit, onOpen: () -> Unit) {
    val colors = LocalLsColors.current
    FocusableCard(onOpen, Modifier.width(200.dp), grow = 1.04f, contentDescription = hit.name) {
        Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ChannelAvatar(hit.name, hit.avatar, size = 84.dp, ring = if (hit.live) LiveRed else Color.Transparent)
            LsText(hit.name, style = LocalLsType.current.body15, maxLines = 1, align = TextAlign.Center)
            if (hit.meta.isNotBlank()) LsText(hit.meta, style = LocalLsType.current.cardMeta, color = colors.dim, maxLines = 2, align = TextAlign.Center)
        }
    }
}
