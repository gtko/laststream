package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamPlatform
import app.laststream.core.repo.StreamingRepository
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.design.LsText
import app.laststream.ui.design.OnScreenKeyboard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.tv.SectionHeader
import app.laststream.ui.screens.tv.TvMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** Attente après la dernière frappe avant de chercher. */
private const val SEARCH_DEBOUNCE_MS = 400L

/** Résultat d'une recherche de chaînes : null pendant la recherche. */
private suspend fun findChannels(repo: StreamingRepository, query: String, platform: String): List<ChannelHit> = try {
    if (query.isBlank()) repo.discover(platform) else repo.searchChannels(query, platform)
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    emptyList()
}

/**
 * Onglet « Mes chaînes » (channels/manage.ts) : recherche YouTube ou Twitch (clavier à l'écran en TV), suggestions,
 * « Suivre », et liste des chaînes suivies avec « Ne plus suivre ».
 */
@Composable
internal fun MyChannels(channels: List<FollowedChannel>, actions: StreamingActions) {
    val t = TvStrings.current
    val repo = LocalAppGraph.current.streaming
    var platform by rememberSaveable { mutableStateOf(StreamPlatform.YOUTUBE) }
    val query = rememberTextFieldState()
    var hits by remember { mutableStateOf<List<ChannelHit>?>(null) }
    LaunchedEffect(platform) {
        snapshotFlow { query.text.toString().trim() }.collectLatest { q ->
            hits = null
            if (q.isNotEmpty()) delay(SEARCH_DEBOUNCE_MS)
            hits = findChannels(repo, q, platform)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        StreamingHead(t.myChannels, t.channelsLead)
        SearchBox(query, platform) { platform = it }
        HitsRow(hits, channels, actions)
        FollowedList(channels, actions)
    }
}

@Composable
private fun SearchBox(query: TextFieldState, platform: String, onPlatform: (String) -> Unit) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    Column(Modifier.padding(horizontal = metrics.gutter).widthIn(max = 560.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsChip("YouTube", platform == StreamPlatform.YOUTUBE, { onPlatform(StreamPlatform.YOUTUBE) })
            LsChip("Twitch", platform == StreamPlatform.TWITCH, { onPlatform(StreamPlatform.TWITCH) })
        }
        LsSearchField(query, placeholder = if (platform == StreamPlatform.TWITCH) t.searchTwitch else t.searchYoutube)
        if (metrics.isTv) {
            OnScreenKeyboard(
                onChar = { c -> query.edit { append(c) } },
                onBackspace = { query.edit { if (length > 0) replace(length - 1, length, "") } },
                onClear = { query.clearText() },
            )
        }
    }
}

@Composable
private fun HitsRow(hits: List<ChannelHit>?, channels: List<FollowedChannel>, actions: StreamingActions) {
    val t = TvStrings.current
    when {
        hits == null -> TvMessage(t.searching)
        hits.isEmpty() -> TvMessage(t.noResults)
        else -> {
            val known = channels.map { it.p + ":" + it.id }.toSet()
            ContentRow(hits, key = { it.platform + it.id }) { _, h -> HitCard(h, h.platform + ":" + h.id in known, actions) }
        }
    }
}

/** Chaînes suivies (`.mc-list`) : nom, plateforme, « Ne plus suivre ». */
@Composable
private fun FollowedList(channels: List<FollowedChannel>, actions: StreamingActions) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionHeader(t.followedChannels + " · " + channels.size)
        if (channels.isEmpty()) TvMessage(t.noChannels)
        Column(Modifier.padding(horizontal = metrics.gutter).widthIn(max = 720.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            channels.forEach { ch -> FollowedRow(ch, actions) }
        }
    }
}

@Composable
private fun FollowedRow(ch: FollowedChannel, actions: StreamingActions) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.surface).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ChannelAvatar(ch.n, null, size = 40.dp)
        Column(Modifier.weight(1f)) {
            LsText(ch.n, style = LocalLsType.current.body15, maxLines = 1)
            LsText(if (ch.p == StreamPlatform.TWITCH) "Twitch" else "YouTube", style = LocalLsType.current.cardMeta, color = colors.dim, maxLines = 1)
        }
        LsButton(t.unfollow, { actions.unfollow(ch) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}
