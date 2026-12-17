package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.api.parseIsoMillis
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamingRules
import app.laststream.core.model.UpcomingItem
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.utcOffsetMinutes
import app.laststream.ui.screens.tv.CardGrid
import app.laststream.ui.screens.tv.SectionHeader
import app.laststream.ui.screens.tv.TvMessage
import app.laststream.ui.screens.tv.rememberMinuteTick

/** Une vidéo est « NOUVEAU » pendant 24 h (`.ch-badge.is-new`). */
private const val FRESH_MS = 24L * 3600 * 1000

/** Panneau d'invitation d'un onglet vide (`.st-void`) : titre, texte, bouton. */
@Composable
internal fun VoidPanel(title: String, text: String, action: String?, compact: Boolean = false, onAction: () -> Unit = {}) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(
        Modifier.padding(horizontal = LocalLsMetrics.current.gutter).fillMaxWidth().widthIn(max = 720.dp)
            .clip(RoundedCornerShape(18.dp)).background(colors.surface).padding(if (compact) 22.dp else 36.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(title, style = type.rowTitle)
        LsText(text, style = type.body15, color = colors.muted)
        if (action != null) LsButton(action, onAction, Modifier.padding(top = 6.dp), size = LsButtonSize.Small)
    }
}

/** Ligne « chaîne · il y a 3 h » d'une vidéo. */
internal fun videoSub(v: FeedVideo, nowMs: Long): String {
    val ago = agoLabel(v.published, nowMs, TvStrings.current)
    return if (ago.isEmpty()) v.channel else v.channel + " · " + ago
}

/** Carte vidéo reliée aux coches « Vu » et « À regarder plus tard ». */
@Composable
internal fun MarkedVideoCard(v: FeedVideo, actions: StreamingActions, nowMs: Long, width: Dp = 300.dp) {
    val (seen, later) = rememberMarks()
    val published = parseIsoMillis(v.published)
    val fresh = published != null && nowMs - published < FRESH_MS
    val marks = VideoMarks(v.id in seen, v.id in later, fresh)
    VideoCard(
        v, marks, videoSub(v, nowMs),
        onOpen = { actions.openVideo(v.id) },
        onSeen = { actions.toggleSeen(v.id, marks.seen) },
        onLater = { actions.toggleLater(v) },
        width = width,
    )
}

/** Rangée des prochaines diffusions (`.st-upcoming`). */
@Composable
internal fun UpcomingRow(list: List<UpcomingItem>, actions: StreamingActions, nowMs: Long) {
    if (list.isEmpty()) return
    val t = TvStrings.current
    val off = utcOffsetMinutes(nowMs)
    ContentRow(list, title = t.upcoming, key = { it.platform + it.id }) { _, u ->
        SimpleVideoCard(
            u.title.ifBlank { u.channel }, u.channel + " · " + whenLabel(u.start, nowMs, off, t), u.thumb,
            badge = if (u.premiere) t.premiere else t.liveKind,
            onOpen = { actions.openUrl(StreamingRules.upcomingUrl(u)) },
        )
    }
}

/** Rangée des lives en cours. */
@Composable
internal fun LivesRow(lives: List<FeedLive>, actions: StreamingActions, avatars: Map<String, String> = emptyMap()) {
    if (lives.isEmpty()) return
    ContentRow(lives, title = TvStrings.current.live, key = { it.login }) { _, l ->
        LiveCard(l, { actions.openLive(l.login) }, avatarUrl = avatars[l.login])
    }
}

/** Rangée « À regarder plus tard » de l'onglet Pour toi. */
@Composable
internal fun LaterRow(actions: StreamingActions) {
    val later by LocalAppGraph.current.streaming.later.collectAsState()
    if (later.isEmpty()) return
    val t = TvStrings.current
    ContentRow(
        later, title = t.watchLater, key = { it.id },
        titleTrailing = { LsButton(t.seeAll, { actions.goTab(StreamingTab.Later) }, size = LsButtonSize.Small, kind = app.laststream.ui.design.LsButtonKind.Ghost) },
    ) { _, v -> LaterCard(v, actions) }
}

@Composable
private fun LaterCard(v: LaterVideo, actions: StreamingActions, width: Dp = 300.dp) {
    SimpleVideoCard(v.t.ifBlank { v.id }, v.c, "https://i.ytimg.com/vi/${v.id}/hqdefault.jpg", null, { actions.openVideo(v.id) }, width = width)
}

/** Onglet « À regarder plus tard » : grille ou invitation. */
@Composable
internal fun LaterContent(actions: StreamingActions) {
    val t = TvStrings.current
    val later by LocalAppGraph.current.streaming.later.collectAsState()
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        StreamingHead(t.watchLater, t.laterLead)
        if (later.isEmpty()) VoidPanel(t.laterEmpty, t.laterEmptyText, null)
        else CardGrid(later) { v -> LaterCard(v, actions, Dp.Unspecified) }
    }
}

/** Onglet « En direct » : lives des chaînes suivies, sinon lives populaires ; puis les prochaines diffusions. */
internal fun LazyListScope.liveTab(state: StreamingState, channels: List<app.laststream.core.model.FollowedChannel>, actions: StreamingActions) {
    item(key = "live") {
        val t = TvStrings.current
        val now by rememberMinuteTick()
        val feed = state.feed
        Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
            StreamingHead(t.live, null)
            when {
                feed == null -> SkeletonRow()
                !feed.twitch -> VoidPanel(t.livesSoon, t.livesSoonText, t.videos) { actions.goTab(StreamingTab.Videos) }
                feed.lives.isNotEmpty() -> CardGrid(feed.lives, minWidth = 320.dp) { l -> LiveCard(l, { actions.openLive(l.login) }, width = Dp.Unspecified, avatarUrl = state.avatars[l.login]) }
                else -> {
                    VoidPanel(t.noneLive, t.noneLiveText, null, compact = true)
                    PopularLives(state, channels, actions)
                }
            }
            UpcomingRow(state.upcoming, actions, now * 1000)
        }
    }
}

/** Grille paresseuse 4 colonnes de vidéos (2 sur mobile) avec chargement infini en fin de liste. */
internal fun LazyListScope.lazyVideoGrid(
    prefix: String,
    videos: List<FeedVideo>,
    actions: StreamingActions,
    more: Boolean,
    onLoadMore: suspend () -> Unit,
) {
    val rows = videos.chunked(4)
    itemsIndexed(rows, key = { i, r -> "$prefix-row-$i-${r.first().id}" }) { _, row ->
        val now by rememberMinuteTick()
        val nowMs = now * 1000
        val metrics = LocalLsMetrics.current
        val cols = if (metrics.isMobile) 2 else 4
        if (cols == 4) {
            VideoGridLine(row, 4, actions, nowMs)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
                row.chunked(2).forEach { sub -> VideoGridLine(sub, 2, actions, nowMs) }
            }
        }
    }
    if (more && videos.isNotEmpty()) {
        item(key = "$prefix-more") {
            LaunchedEffect(videos.size) { onLoadMore() }
            TvMessage("…")
        }
    }
}

@Composable
private fun VideoGridLine(items: List<FeedVideo>, cols: Int, actions: StreamingActions, nowMs: Long) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = LocalLsMetrics.current.gutter),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        items.forEach { v -> Box(Modifier.weight(1f)) { MarkedVideoCard(v, actions, nowMs, Dp.Unspecified) } }
        repeat((cols - items.size).coerceAtLeast(0)) { Spacer(Modifier.weight(1f)) }
    }
}

/** Onglet « Vidéos » : grille 4 colonnes avec défilement infini (moreVideos.ts). */
internal fun LazyListScope.videosTab(state: StreamingState, actions: StreamingActions) {
    item(key = "videos-head") {
        LaunchedEffect(state) { if (state.videos.isEmpty()) state.loadMore() }
        StreamingHead(TvStrings.current.videos, null)
    }
    when {
        state.videos.isNotEmpty() -> lazyVideoGrid("videos", state.videos, actions, state.more) { state.loadMore() }
        state.more -> item(key = "videos-sk") { SkeletonRow() }
        else -> item(key = "videos-empty") {
            val t = TvStrings.current
            VoidPanel(t.noNewVideo, t.noNewVideoText, null)
        }
    }
}
