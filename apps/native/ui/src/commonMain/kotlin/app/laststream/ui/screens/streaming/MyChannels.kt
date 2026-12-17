package app.laststream.ui.screens.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.core.repo.StreamingRepository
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
import app.laststream.ui.screens.tv.TvMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** Attente après la dernière frappe avant de chercher. */
private const val SEARCH_DEBOUNCE_MS = 350L

private fun mcText(fr: String, en: String): String = if (Strings.current.code == "en") en else fr

private data class YtTheme(val id: String, val fr: String, val en: String)

private val YT_THEMES = listOf(
    YtTheme("sciences", "Sciences", "Science"),
    YtTheme("jeux", "Jeux vidéo", "Gaming"),
    YtTheme("humour", "Humour", "Comedy"),
    YtTheme("cuisine", "Cuisine", "Cooking"),
    YtTheme("tech", "Tech", "Tech"),
    YtTheme("histoire", "Histoire", "History"),
    YtTheme("cinema", "Cinéma", "Cinema"),
    YtTheme("musique", "Musique", "Music"),
    YtTheme("actu", "Actualité", "News"),
    YtTheme("sport", "Sport", "Sports"),
)

/** Résultat d'une recherche ou découverte de chaînes. */
private suspend fun findChannels(repo: StreamingRepository, query: String, platform: String, theme: String): List<ChannelHit> = try {
    if (query.isBlank()) repo.discover(platform, if (platform == StreamPlatform.YOUTUBE) theme else "")
    else repo.searchChannels(query, platform)
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    emptyList()
}

/**
 * Onglet « Mes chaînes » (`channels/page.ts`, `discover.ts`) :
 * - « Ajouter une chaîne » (onglets YouTube / Twitch, champ + bouton Chercher, « À découvrir » par thème en grille 5 colonnes,
 *   imports Google Takeout `.csv` abonnements et `.json`/`.html` historique) ;
 * - « Chaînes suivies » avec avatars réels et bouton « Ne plus suivre ».
 */
@Composable
internal fun MyChannels(channels: List<FollowedChannel>, state: StreamingState, actions: StreamingActions) {
    val t = TvStrings.current
    val repo = LocalAppGraph.current.streaming
    val scope = rememberCoroutineScope()
    val english = Strings.current.code == "en"
    var platform by rememberSaveable { mutableStateOf(StreamPlatform.YOUTUBE) }
    var theme by rememberSaveable { mutableStateOf(YT_THEMES.first().id) }
    var submitTick by remember { mutableIntStateOf(0) }
    val query = rememberTextFieldState()
    var hits by remember { mutableStateOf<List<ChannelHit>?>(null) }
    var statusMsg by remember { mutableStateOf<Pair<String, Boolean>?>(null) }

    LaunchedEffect(platform, theme, submitTick) {
        snapshotFlow { query.text.toString().trim() }.collectLatest { q ->
            hits = null
            if (q.isNotEmpty() && submitTick == 0) delay(SEARCH_DEBOUNCE_MS)
            val found = findChannels(repo, q, platform, theme)
            state.rememberAvatars(found)
            hits = found
        }
    }

    val onImportCsv: (String) -> Unit = { csv ->
        scope.launch { statusMsg = importTakeoutSubscriptions(repo, csv, english) }
    }
    val onImportHistory: (String) -> Unit = { raw ->
        scope.launch { statusMsg = importTakeoutHistory(repo, raw, english) }
    }

    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        StreamingHead(t.myChannels, t.channelsLead)
        AddChannelSection(
            query = query,
            platform = platform,
            theme = theme,
            hits = hits,
            channels = channels,
            actions = actions,
            statusMsg = statusMsg,
            onPlatform = { platform = it; query.clearText(); submitTick = 0 },
            onTheme = { theme = it },
            onSubmit = { submitTick++ },
            onClear = { query.clearText(); submitTick = 0 },
            onImportCsv = onImportCsv,
            onImportHistory = onImportHistory,
        )
        FollowedList(channels, state.avatars, actions)
    }
}

private suspend fun importTakeoutSubscriptions(repo: StreamingRepository, csv: String, english: Boolean): Pair<String, Boolean> {
    val parsed = TakeoutImport.parseSubscriptionsCsv(csv)
    if (parsed.isEmpty()) return (if (english) "No subscription found in this file." else "Aucun abonnement trouvé dans ce fichier.") to true
    var added = 0
    for (ch in parsed) {
        val ok = repo.follow(ch).getOrDefault(false)
        if (ok) added++ else break
    }
    val msg = if (english) "$added channels added." else "$added chaînes ajoutées."
    return msg to false
}

private suspend fun importTakeoutHistory(repo: StreamingRepository, raw: String, english: Boolean): Pair<String, Boolean> {
    val ids = TakeoutImport.parseWatchHistoryIds(raw)
    if (ids.isEmpty()) return (if (english) "No YouTube video found in this file." else "Aucune vidéo YouTube trouvée dans ce fichier.") to true
    for (id in ids) runCatching { repo.markSeen(id, true) }
    val msg = if (english) "${ids.size} videos marked as watched." else "${ids.size} vidéos marquées comme vues."
    return msg to false
}

@Composable
private fun AddChannelSection(
    query: TextFieldState,
    platform: String,
    theme: String,
    hits: List<ChannelHit>?,
    channels: List<FollowedChannel>,
    actions: StreamingActions,
    statusMsg: Pair<String, Boolean>? = null,
    onPlatform: (String) -> Unit = {},
    onTheme: (String) -> Unit = {},
    onSubmit: () -> Unit = {},
    onClear: () -> Unit = {},
    onImportCsv: (String) -> Unit = {},
    onImportHistory: (String) -> Unit = {},
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(18.dp)
    val twitchHint = mcText(
        "Les lives de tes streamers apparaissent dans « En direct maintenant » dès qu’ils démarrent.",
        "Your streamers’ lives appear in “Live now” as soon as they start.",
    )
    Column(
        Modifier.padding(horizontal = metrics.gutter).fillMaxWidth()
            .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        LsText(mcText("Ajouter une chaîne", "Add a channel"), style = LocalLsType.current.rowTitle)
        SearchBarBlock(query, platform, onPlatform, onSubmit)
        statusMsg?.let { (msg, err) ->
            LsText(msg, style = LocalLsType.current.body15, color = if (err) colors.danger else colors.accent)
        }
        DiscoverBlock(query.text.toString().trim(), platform, theme, hits, channels, onTheme, onClear, actions)
        if (platform == StreamPlatform.YOUTUBE) TakeoutBlock(onImportCsv, onImportHistory)
        else LsText(twitchHint, style = LocalLsType.current.cardMeta, color = colors.dim)
    }
}

@Composable
private fun SearchBarBlock(query: TextFieldState, platform: String, onPlatform: (String) -> Unit, onSubmit: () -> Unit) {
    val t = TvStrings.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsChip("YouTube", platform == StreamPlatform.YOUTUBE, { onPlatform(StreamPlatform.YOUTUBE) })
            LsChip("Twitch", platform == StreamPlatform.TWITCH, { onPlatform(StreamPlatform.TWITCH) })
        }
        Row(Modifier.fillMaxWidth().widthIn(max = 680.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                LsSearchField(query, placeholder = if (platform == StreamPlatform.TWITCH) t.searchTwitch else t.searchYoutube)
            }
            LsButton(t.searchAction, onSubmit, size = LsButtonSize.Small)
        }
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
private fun DiscoverBlock(
    q: String,
    platform: String,
    theme: String,
    hits: List<ChannelHit>?,
    channels: List<FollowedChannel>,
    onTheme: (String) -> Unit = {},
    onClear: () -> Unit = {},
    actions: StreamingActions,
) {
    val heading = when {
        q.isNotEmpty() -> mcText("Résultats pour « $q »", "Results for “$q”")
        platform == StreamPlatform.YOUTUBE -> mcText("À découvrir", "Discover")
        else -> TvStrings.current.liveInFrench
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(heading, style = LocalLsType.current.body15)
            if (q.isNotEmpty()) LsButton(mcText("Effacer", "Clear"), onClear, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        if (q.isEmpty() && platform == StreamPlatform.YOUTUBE) ThemeChipsRow(theme, onTheme)
        HitsGrid(hits, channels, actions)
    }
}

@Composable
private fun ThemeChipsRow(theme: String, onTheme: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        YT_THEMES.forEach { th -> LsChip(mcText(th.fr, th.en), theme == th.id, { onTheme(th.id) }) }
    }
}

@Composable
private fun HitsGrid(hits: List<ChannelHit>?, channels: List<FollowedChannel>, actions: StreamingActions) {
    val t = TvStrings.current
    val cols = if (LocalLsMetrics.current.isMobile) 2 else 5
    when {
        hits == null -> TvMessage(t.searching)
        hits.isEmpty() -> TvMessage(t.noResults)
        else -> {
            val known = channels.map { it.p + ":" + it.id }.toSet()
            Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                hits.chunked(cols).forEach { line ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        line.forEach { h ->
                            Box(Modifier.weight(1f)) { HitCard(h, h.platform + ":" + h.id in known, actions, width = Dp.Unspecified) }
                        }
                        repeat((cols - line.size).coerceAtLeast(0)) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun TakeoutBlock(onImportCsv: (String) -> Unit, onImportHistory: (String) -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val pickCsv = rememberTextFilePicker(mcText("Abonnements YouTube (.csv)", "YouTube subscriptions (.csv)"), listOf("csv"), onImportCsv)
    val pickHistory = rememberTextFilePicker(mcText("Historique YouTube (.json, .html)", "YouTube history (.json, .html)"), listOf("json", "html"), onImportHistory)
    val csvHint = mcText(
        "Dans Google Takeout, exporte « YouTube et YouTube Music », puis choisis le fichier subscriptions.csv. Il reste sur cet appareil : rien n’est lu sur ton compte Google.",
        "In Google Takeout, export “YouTube and YouTube Music”, then choose subscriptions.csv. It stays on this device.",
    )
    val historyHint = mcText(
        "Dans le même export, choisis historique/watch-history (JSON ou HTML) : les vidéos que tu as vues sur YouTube sont cochées « Vu », sur tous tes appareils.",
        "In the same export, choose history/watch-history (JSON or HTML): watched videos are marked “Watched” across all your devices.",
    )
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsButton(mcText("Importer mes abonnements YouTube", "Import my YouTube subscriptions"), pickCsv, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsText(csvHint, style = type.cardMeta, color = colors.dim)
        LsButton(mcText("Importer mon historique YouTube", "Import my YouTube watch history"), pickHistory, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsText(historyHint, style = type.cardMeta, color = colors.dim)
    }
}

/** Chaînes suivies (`.ch-list`) : avatar réel, nom, plateforme, « Ne plus suivre ». */
@Composable
private fun FollowedList(channels: List<FollowedChannel>, avatars: Map<String, String>, actions: StreamingActions) {
    val t = TvStrings.current
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(18.dp)
    Column(
        Modifier.padding(horizontal = metrics.gutter).fillMaxWidth()
            .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText("${t.followedChannels} · ${channels.size} / ${StreamingRules.MAX_CHANNELS}", style = LocalLsType.current.rowTitle)
        if (channels.isEmpty()) {
            LsText(t.noChannels, style = LocalLsType.current.body15, color = colors.muted)
        } else {
            Column(Modifier.widthIn(max = 760.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                channels.forEach { ch -> FollowedRow(ch, avatars[ch.id], actions) }
            }
        }
    }
}

@Composable
private fun FollowedRow(ch: FollowedChannel, avatarUrl: String?, actions: StreamingActions) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.surface2).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        ChannelAvatar(ch.n, avatarUrl, size = 40.dp)
        Column(Modifier.weight(1f)) {
            LsText(ch.n, style = LocalLsType.current.body15, maxLines = 1)
            LsText(if (ch.p == StreamPlatform.TWITCH) "Twitch" else "YouTube", style = LocalLsType.current.cardMeta, color = colors.dim, maxLines = 1)
        }
        LsButton(t.unfollow, { actions.unfollow(ch) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}
