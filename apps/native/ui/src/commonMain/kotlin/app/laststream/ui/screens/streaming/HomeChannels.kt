package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.StreamFeed
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.tv.rememberMinuteTick
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/** Les nouveautés de l'accueil sont relues toutes les deux minutes tant qu'il est affiché (`REFRESH_MS` de homeRows.ts). */
private const val REFRESH_MS = 2 * 60_000L

/** Vidéos montrées au plus dans « Nouvelles vidéos de tes chaînes ». */
private const val HOME_VIDEOS_MAX = 20

/** Point rouge du direct (`.ch-dot`). */
private val LiveDot = Color(0xFFE0262B)

/** Fil de l'accueil : null tant qu'il n'est pas lu (rien ne s'affiche), le dernier lu reste en cas d'échec. */
private suspend fun readFeed(load: suspend () -> StreamFeed, last: StreamFeed?): StreamFeed? = try {
    load()
} catch (e: CancellationException) {
    throw e
} catch (_: Throwable) {
    last
}

/**
 * Fil des chaînes suivies, relu toutes les deux minutes ; à garder au niveau de l'accueil : quand la rangée entre dans la
 * liste (défilement, recherche de focus télécommande), elle a déjà son contenu et le focus peut y descendre.
 */
@Composable
fun rememberHomeChannelFeed(): StreamFeed? {
    val repo = LocalAppGraph.current.streaming
    val channels by repo.channels.collectAsState()
    var feed by remember { mutableStateOf<StreamFeed?>(null) }
    LaunchedEffect(channels) {
        if (channels.isEmpty()) return@LaunchedEffect
        while (true) {
            feed = readFeed({ repo.feed() }, feed)
            delay(REFRESH_MS)
        }
    }
    return feed
}

/**
 * Rangées Streaming de l'accueil (ui/channels/homeRows.ts, flag « youtube-twitch », hors profil enfant) : sans chaîne
 * suivie, l'encadré « Tes chaînes YouTube et Twitch » et « Ajouter des chaînes » ; sinon « En direct maintenant » (point
 * rouge) et « Nouvelles vidéos de tes chaînes » (20 au plus, lien « Gérer »), relues toutes les deux minutes.
 */
@Composable
fun HomeChannelRows(kid: Boolean, modifier: Modifier = Modifier, feed: StreamFeed? = rememberHomeChannelFeed()) {
    val repo = LocalAppGraph.current.streaming
    val enabled by repo.enabled.collectAsState()
    if (!enabled || kid) return
    val channels by repo.channels.collectAsState()
    if (channels.isEmpty()) {
        HomeChannelsEmpty(modifier)
        return
    }
    val f = feed ?: return
    val nav = LocalNavigator.current
    val uri = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val actions = remember(repo) { StreamingActions(repo, scope, { uri.openUri(it) }, { nav.go(Route.Streaming) }) }
    val t = TvStrings.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(LocalLsMetrics.current.rowsGap)) {
        if (f.lives.isNotEmpty()) {
            ContentRow(
                f.lives, title = t.liveNow, key = { it.login },
                titleLeading = { Box(Modifier.size(10.dp).clip(CircleShape).background(LiveDot)) },
            ) { _, l -> LiveCard(l, { actions.openLive(l.login) }) }
        }
        if (f.videos.isNotEmpty()) {
            val tick by rememberMinuteTick()
            val now = tick * 1000
            ContentRow(
                f.videos.take(HOME_VIDEOS_MAX), title = t.newVideos, key = { it.id },
                titleTrailing = { app.laststream.ui.screens.home.RowLink(t.manage, { nav.go(Route.Streaming) }) },
            ) { _, v -> MarkedVideoCard(v, actions, now) }
        }
    }
}

/** Aucune chaîne suivie : titre, phrase et « Ajouter des chaînes » dans un encadré (`.ch-box`). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HomeChannelsEmpty(modifier: Modifier) {
    val t = TvStrings.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val g = LocalLsMetrics.current.gutter
    val shape = RoundedCornerShape(18.dp)
    Column(modifier.padding(horizontal = g), verticalArrangement = Arrangement.spacedBy(LocalLsMetrics.current.rowTitleGap)) {
        LsText(t.homeChannels, style = type.rowTitle, maxLines = 1)
        FlowRow(
            Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line2, shape).padding(24.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            LsText(t.homeChannelsText, Modifier.weight(1f).widthIn(min = 320.dp), style = type.bodySmall.copy(fontSize = 14.sp), color = colors.muted)
            LsButton(t.addChannels, { nav.go(Route.Streaming) })
        }
    }
}
