package app.laststream.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey

/** Entrée lisible hors connexion issue d'un téléchargement terminé (parité `apps/web/src/ui/offlineHome.ts`). */
@Immutable
data class OfflineTitleEntry(
    val id: String,
    val title: TitleSummary,
    val season: Int? = null,
    val episode: Int? = null,
    val caption: String? = null,
) {
    fun toPlayRequest(): PlayRequest = PlayRequest(
        title = title,
        season = season,
        episode = episode,
        startSec = title.resumePositionSec ?: 0.0,
    )
}

/** Logique pure de l'accueil hors-ligne : sélection des téléchargements terminés et clés de titres disponibles. */
object OfflineHomeLogic {
    fun completedEntries(downloads: List<DownloadItem>): List<OfflineTitleEntry> =
        downloads
            .filter { it.state == DownloadState.Done }
            .map { item ->
                val epCaption = if (item.season != null && item.episode != null) "S${item.season} · É${item.episode}" else null
                OfflineTitleEntry(
                    id = item.id,
                    title = item.title,
                    season = item.season,
                    episode = item.episode,
                    caption = epCaption,
                )
            }

    fun offlineTitleKeys(downloads: List<DownloadItem>): Set<String> =
        downloads
            .asSequence()
            .filter { it.state == DownloadState.Done }
            .map { HomeLayoutEngine.titleKey(it.title) }
            .toSet()

    fun offlineRow(downloads: List<DownloadItem>, title: String): HomeRow? {
        val titles = downloads
            .filter { it.state == DownloadState.Done }
            .map { it.title }
            .distinctBy { HomeLayoutEngine.titleKey(it) }
        return titles.takeIf { it.isNotEmpty() }?.let { HomeRow("offline-downloads", title, it, RowStyle.Posters) }
    }
}

/** Actions de l'écran d'accueil hors connexion. */
data class OfflineHomeActions(
    val onPlay: (PlayRequest) -> Unit,
    val onRetry: () -> Unit,
    val onOpenSettings: () -> Unit,
    val onOpenDownloads: () -> Unit,
)

/**
 * Accueil hors connexion (parité `offlineHome.ts`) : affiché lorsque le catalogue ne répond pas ou en mode hors-ligne.
 * Propose la lecture directe des titres téléchargés, « Réessayer », « Réglages » et un accès aux téléchargements.
 */
@Composable
fun OfflineHomeView(
    entries: List<OfflineTitleEntry>,
    retryFocus: FocusRequester,
    memory: FocusMemory,
    actions: OfflineHomeActions,
    modifier: Modifier = Modifier,
    noNetwork: Boolean = true,
) {
    val metrics = LocalLsMetrics.current
    val en = Strings.current.code == "en"
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        OfflineStatusCard(entries.isEmpty(), noNetwork, en, retryFocus, actions)
        if (entries.isNotEmpty()) {
            OfflineDownloadsRow(entries, memory, en, actions.onPlay)
        }
    }
}

@Composable
private fun OfflineStatusCard(
    empty: Boolean,
    noNetwork: Boolean,
    en: Boolean,
    retryFocus: FocusRequester,
    actions: OfflineHomeActions,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = metrics.gutter)
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.line2, shape)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsText(offlineHeading(noNetwork, en), style = type.rowTitle.copy(fontWeight = FontWeight.Bold), color = colors.text)
        LsText(offlineMessage(empty, en), style = type.body15, color = colors.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton(Strings.current.retry, actions.onRetry, kind = LsButtonKind.Primary, size = LsButtonSize.Small, focusRequester = retryFocus)
            LsButton(Strings.current.settings, actions.onOpenSettings, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            if (empty) {
                val dlLabel = if (en) "View downloads" else "Voir les téléchargements"
                LsButton(dlLabel, actions.onOpenDownloads, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}

@Composable
private fun OfflineDownloadsRow(
    entries: List<OfflineTitleEntry>,
    memory: FocusMemory,
    en: Boolean,
    onPlay: (PlayRequest) -> Unit,
) {
    val badge = if (en) "Offline" else "Hors-ligne"
    ContentRow(
        items = entries,
        title = if (en) "Downloaded" else "Téléchargés",
        key = { it.id },
    ) { _, entry ->
        val sub = entry.caption ?: offlineMediaLabel(entry.title.type, en)
        PosterCard(
            title = entry.title.title,
            imageUrl = entry.title.posterUrl,
            onClick = { onPlay(entry.toPlayRequest()) },
            modifier = Modifier.focusKey(memory, "offline:${entry.id}"),
            subtitle = sub,
            badge = badge,
        )
    }
}

private fun offlineHeading(noNetwork: Boolean, en: Boolean): String = when {
    noNetwork && en -> "No internet connection"
    noNetwork -> "Pas de connexion internet"
    en -> "Catalog is unreachable"
    else -> "Le catalogue ne répond pas"
}

private fun offlineMessage(empty: Boolean, en: Boolean): String = when {
    empty && en -> "Nothing is available offline yet. Download movies or episodes to watch without internet."
    empty -> "Rien n’est disponible hors connexion pour l’instant. Télécharge des titres pour les regarder sans internet."
    en -> "Showing only what can be played offline: your downloaded titles."
    else -> "Seul ce qui se lit sans internet est affiché : tes titres téléchargés."
}

private fun offlineMediaLabel(type: MediaType, en: Boolean): String = when {
    type == MediaType.Series && en -> "Series"
    type == MediaType.Series -> "Série"
    en -> "Movie"
    else -> "Film"
}
