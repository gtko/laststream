package app.laststream.player.mpv

import app.laststream.player.MediaChapter
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.io.File

/** Lecture de la propriété `chapter-list` (JSON de mpv : `[{"title": "…", "time": 12.5}, …]`). Logique pure. */
internal object MpvChapters {
    private val json = Json { ignoreUnknownKeys = true }

    fun parse(text: String?): List<MediaChapter> {
        if (text.isNullOrBlank()) return emptyList()
        val array = runCatching { json.parseToJsonElement(text) as? JsonArray }.getOrNull() ?: return emptyList()
        return array.mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            val time = (obj["time"] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() && it >= 0 } ?: return@mapNotNull null
            MediaChapter((obj["title"] as? JsonPrimitive)?.contentOrNull.orEmpty().trim(), time)
        }.sortedBy { it.startSec }
    }
}

/** Dossier des extraits vidéo du bureau : `Vidéos/Laststream` (ou `Videos/Laststream`) du dossier personnel. */
internal object ClipFolder {
    fun pick(home: String): File {
        val fr = File(home, "Vidéos")
        val base = if (fr.isDirectory) fr else File(home, "Videos")
        return File(base, "Laststream")
    }
}
