package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FeedVideo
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
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.screens.tv.SectionHeader
import app.laststream.ui.screens.tv.TvMessage
import app.laststream.ui.screens.tv.rememberMinuteTick

/** Chaîne thématique du bloc « Mode TV : zappe entre tes créateurs » (`page.ts` `tvChannels`). */
internal data class TvThemeChannel(val name: String, val count: Int, val firstVideoId: String?, val firstLiveLogin: String?)

internal fun buildTvThemes(feed: StreamFeed, english: Boolean): List<TvThemeChannel> {
    val out = ArrayList<TvThemeChannel>()
    if (feed.videos.isNotEmpty()) {
        out += TvThemeChannel(if (english) "My subscriptions" else "Mes abonnements", feed.videos.size, feed.videos.first().id, null)
    }
    if (feed.lives.isNotEmpty()) {
        out += TvThemeChannel(if (english) "Live" else "En direct", feed.lives.size, null, feed.lives.first().login)
    }
    val byChannel = LinkedHashMap<String, MutableList<FeedVideo>>()
    for (v in feed.videos) byChannel.getOrPut(v.channelId) { ArrayList() }.add(v)
    for (list in byChannel.values) {
        if (list.size > 1) out += TvThemeChannel(list.first().channel, list.size, list.first().id, null)
    }
    return out
}

/** Fusionne les vidéos du flux et les pages déjà chargées, sans doublon. */
internal fun mergedFeedVideos(feed: StreamFeed, paged: List<FeedVideo>): List<FeedVideo> {
    if (paged.isEmpty()) return feed.videos
    val known = feed.videos.map { it.id }.toHashSet()
    return feed.videos + paged.filter { it.id !in known }
}

/** Onglet « Pour toi » (streaming.ts `pourToiHTML`) : Tes chaînes, lives, prochaines diffusions, grille infinie, Mode TV, Plus tard. */
internal fun LazyListScope.forYouTab(
    state: StreamingState,
    channels: List<FollowedChannel>,
    pick: String,
    onPick: (String) -> Unit,
    actions: StreamingActions,
) {
    val feed = state.feed
    item(key = "fy-head") { StreamingHead(TvStrings.current.streaming, TvStrings.current.streamingLead) }
    item(key = "fy-channels") {
        val live = feed?.lives.orEmpty().map { it.login }.toSet()
        YourChannels(channels, state.avatars, live, pick, onPick) { actions.goTab(StreamingTab.Channels) }
    }
    if (feed == null) {
        item(key = "fy-sk") { SkeletonRow() }
        return
    }
    val picked = channels.firstOrNull { it.id == pick }
    val lives = feed.lives.filter { picked == null || it.login == picked.id }
    val upcoming = state.upcoming.filter { picked == null || it.channelId == picked.id }
    val videos = StreamingRules.withoutUpcoming(mergedFeedVideos(feed, state.videos), state.upcoming)
        .filter { picked == null || it.channelId == picked.id }
    if (lives.isNotEmpty()) item(key = "fy-lives") { LivesRow(lives, actions, state.avatars) }
    if (upcoming.isNotEmpty()) {
        item(key = "fy-upcoming") {
            val now by rememberMinuteTick()
            UpcomingRow(upcoming, actions, now * 1000)
        }
    }
    forYouVideosSection(videos, picked, lives.isEmpty() && upcoming.isEmpty(), state, actions)
    if (feed.videos.isNotEmpty() || feed.lives.isNotEmpty()) {
        item(key = "fy-tv") { TvModeBlock(feed, actions) }
    }
    item(key = "fy-later") { LaterRow(actions) }
}

private fun LazyListScope.forYouVideosSection(
    videos: List<FeedVideo>,
    picked: FollowedChannel?,
    noneAbove: Boolean,
    state: StreamingState,
    actions: StreamingActions,
) {
    when {
        videos.isNotEmpty() -> {
            item(key = "fy-vid-head") {
                val t = TvStrings.current
                SectionHeader(picked?.let { t.newVideosOf.replace("{name}", it.n) } ?: t.newVideos)
            }
            lazyVideoGrid("fy", videos, actions, picked == null && state.more) { state.loadMore() }
        }
        picked != null -> item(key = "fy-vid-empty") { TvMessage(TvStrings.current.noNewVideoOf.replace("{name}", picked.n)) }
        noneAbove -> item(key = "fy-void") {
            val t = TvStrings.current
            VoidPanel(t.nothingNew, t.nothingNewText, t.addChannels) { actions.goTab(StreamingTab.Channels) }
        }
    }
}

/** « Tes chaînes » : avatars suivis (live en tête) + pastille circulaire « + Ajouter » à la fin de la rangée. */
@Composable
private fun YourChannels(
    channels: List<FollowedChannel>,
    avatars: Map<String, String>,
    live: Set<String>,
    pick: String,
    onPick: (String) -> Unit,
    onAdd: () -> Unit,
) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    val sorted = channels.sortedByDescending { it.p == StreamPlatform.TWITCH && it.id in live }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SectionHeader(t.yourChannels)
        LazyRow(
            contentPadding = PaddingValues(horizontal = metrics.gutter, vertical = metrics.ringRoom),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(sorted, key = { it.p + it.id }) { ch ->
                ChannelBubble(ch, avatars[ch.id], ch.id in live, ch.id == pick) { onPick(ch.id) }
            }
            item(key = "add-channel") { AddChannelBubble(t.add, onAdd) }
        }
    }
}

@Composable
private fun ChannelBubble(ch: FollowedChannel, avatarUrl: String?, live: Boolean, picked: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val ring = when {
        live -> LiveRed
        picked -> colors.accent
        else -> Color.Transparent
    }
    val label = if (live) TvStrings.current.isLive.replace("{name}", ch.n) else TvStrings.current.videosOf.replace("{name}", ch.n)
    FocusableCard(onClick, Modifier.width(88.dp), grow = 1.06f, contentDescription = label) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ChannelAvatar(ch.n, avatarUrl, size = 72.dp, ring = ring)
            LsText(ch.n, style = LocalLsType.current.cardMeta, color = if (picked) colors.textHi else colors.muted, maxLines = 1, align = TextAlign.Center)
        }
    }
}

/** Pastille circulaire « + Ajouter » en fin de rangée « Tes chaînes » (`streaming.ts` `.st-add`). */
@Composable
private fun AddChannelBubble(label: String, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    FocusableCard(onClick, Modifier.width(88.dp), grow = 1.06f, contentDescription = label) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(
                Modifier.size(72.dp).clip(CircleShape).background(colors.surface2).border(1.dp, colors.line, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                LsIcon(LsIcons.Plus, tint = colors.textHi, size = 26.dp, contentDescription = null)
            }
            LsText(label, style = LocalLsType.current.cardMeta, color = colors.muted, maxLines = 1, align = TextAlign.Center)
        }
    }
}

private fun launchTvTheme(th: TvThemeChannel, actions: StreamingActions) {
    th.firstVideoId?.let { actions.openVideo(it); return }
    th.firstLiveLogin?.let { actions.openLive(it) }
}

/** Bloc « Mode TV : zappe entre tes créateurs » (`streaming.ts:80-87`). */
@Composable
private fun TvModeBlock(feed: StreamFeed, actions: StreamingActions) {
    val english = Strings.current.code == "en"
    val themes = buildTvThemes(feed, english).take(6)
    if (themes.isEmpty()) return
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(18.dp)
    val title = if (english) "TV mode: flip through your creators" else "Mode TV : zappe entre tes créateurs"
    val lead = if (english) "Channels that play back to back. Up and down to switch, just like TV."
    else "Des chaînes qui s’enchaînent toutes seules. Haut et bas pour changer, comme à la télé."
    val cta = if (english) "Start TV mode" else "Lancer le mode TV"
    Column(
        Modifier.padding(horizontal = LocalLsMetrics.current.gutter).fillMaxWidth()
            .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                LsText(title, style = type.rowTitle)
                LsText(lead, style = type.body15, color = colors.muted)
            }
            LsButton(cta, { launchTvTheme(themes.first(), actions) }, size = LsButtonSize.Small)
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(themes.withIndex().toList(), key = { it.index }) { (idx, th) ->
                TvThemeChip(idx + 1, th, english) { launchTvTheme(th, actions) }
            }
        }
    }
}

@Composable
private fun TvThemeChip(index: Int, theme: TvThemeChannel, english: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val countText = if (english) "${theme.count} videos" else "${theme.count} vidéos"
    FocusableCard(onClick, grow = 1.03f, contentDescription = "${theme.name} · $countText") {
        Row(
            Modifier.clip(RoundedCornerShape(12.dp)).background(colors.surface2).border(1.dp, colors.line, RoundedCornerShape(12.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            LsText(index.toString(), style = type.body15.copy(fontWeight = FontWeight.Bold), color = colors.accent)
            Column {
                LsText(theme.name, style = type.body15.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                LsText(countText, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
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
internal fun HitCard(hit: ChannelHit, following: Boolean, actions: StreamingActions, width: androidx.compose.ui.unit.Dp = 200.dp) {
    val t = TvStrings.current
    val url = if (hit.platform == StreamPlatform.TWITCH) StreamingRules.twitchUrl(hit.id) else "https://www.youtube.com/channel/${hit.id}"
    val mod = if (width == androidx.compose.ui.unit.Dp.Unspecified) Modifier.fillMaxWidth() else Modifier.width(width)
    Column(mod, verticalArrangement = Arrangement.spacedBy(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        HitFace(hit, mod) { actions.openUrl(url) }
        LsButton(
            if (following) "✓ " + t.following else t.follow,
            {
                if (following) actions.unfollow(FollowedChannel(hit.platform, hit.id, hit.name))
                else actions.follow(FollowedChannel(hit.platform, hit.id, hit.name))
            },
            kind = if (following) LsButtonKind.Ghost else LsButtonKind.Primary,
            size = LsButtonSize.Small,
        )
    }
}

@Composable
private fun HitFace(hit: ChannelHit, modifier: Modifier, onOpen: () -> Unit) {
    val colors = LocalLsColors.current
    FocusableCard(onOpen, modifier, grow = 1.04f, contentDescription = hit.name) {
        Column(Modifier.fillMaxWidth().padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ChannelAvatar(hit.name, hit.avatar, size = 84.dp, ring = if (hit.live) LiveRed else Color.Transparent)
            LsText(hit.name, style = LocalLsType.current.body15.copy(fontWeight = FontWeight.SemiBold), maxLines = 1, align = TextAlign.Center)
            val meta = hit.meta.ifBlank { if (hit.platform == StreamPlatform.TWITCH) "Twitch" else "YouTube" }
            LsText(meta, style = LocalLsType.current.cardMeta, color = colors.dim, maxLines = 2, align = TextAlign.Center)
        }
    }
}
