package app.laststream.ui.screens.streaming

import androidx.compose.runtime.Composable
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules

/**
 * Parseurs Google Takeout pour « Mes chaînes » (`data/channels.ts` `parseTakeoutCsv`, `ui/channels/seenMarks.ts`) :
 * les fichiers restent lus localement sur l'appareil.
 */
internal object TakeoutImport {
    private val CSV_LINE = Regex("""^\s*(UC[A-Za-z0-9_-]{22})\s*,\s*[^,]*,\s*(.*)$""")
    private val WATCH_ID = Regex("""(?:youtube\.com/watch\?v=|youtu\.be/)([A-Za-z0-9_-]{11})""")

    /** Abonnements YouTube (`subscriptions.csv` : `Channel Id,Channel Url,Channel Title`). */
    fun parseSubscriptionsCsv(csv: String): List<FollowedChannel> {
        val out = ArrayList<FollowedChannel>()
        for (line in csv.lineSequence()) {
            val m = CSV_LINE.matchEntire(line) ?: continue
            val id = m.groupValues[1]
            val rawName = m.groupValues[2].trim().removePrefix("\"").removeSuffix("\"").replace("\"\"", "\"")
            out += FollowedChannel(StreamPlatform.YOUTUBE, id, rawName.ifBlank { id })
        }
        return StreamingRules.cleanChannels(out)
    }

    /** Historique YouTube (`watch-history.json` ou `.html`) : identifiants vidéo uniques (plus récents d'abord). */
    fun parseWatchHistoryIds(content: String): List<String> =
        WATCH_ID.findAll(content)
            .map { it.groupValues[1] }
            .filter(StreamingRules::isYoutubeVideoId)
            .distinct()
            .take(StreamingRules.SEEN_MAX)
            .toList()
}

/** Ouvre un sélecteur de fichier local (`.csv`, `.json`, `.html`) et renvoie son contenu texte. */
@Composable
internal expect fun rememberTextFilePicker(
    title: String,
    extensions: List<String>,
    onLoaded: (String) -> Unit,
): () -> Unit
