package app.laststream.ui.screens.player

import app.laststream.core.model.Episode
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment

/** Épisode rappelé dans « Précédemment ». */
data class RecapEpisode(val season: Int, val episode: Int, val name: String, val text: String)

/** « Précédemment » : épisodes juste avant le dernier (synopsis raccourcis), puis le dernier (synopsis entier). */
data class Recap(val before: List<RecapEpisode>, val last: RecapEpisode)

/**
 * « Précédemment » sans IA (apps/web/src/data/previously.ts, LAST-1724) : synopsis TMDB des épisodes qui précèdent
 * l'épisode lu, jamais le sien ni les suivants. Pur, testé.
 */
object RecapBuilder {
    private const val BEFORE = 3
    private const val SHORT = 220

    /** Premières phrases d'un texte sans dépasser [max] caractères (coupé au mot, avec « … », si une phrase est trop longue). */
    fun firstSentences(text: String, max: Int): String {
        val clean = text.replace(Regex("\\s+"), " ").trim()
        if (clean.length <= max) return clean
        val parts = Regex("[^.!?…]+[.!?…]+[\"»”)]?\\s*").findAll(clean).map { it.value }
        val out = StringBuilder()
        for (p in parts) {
            if ((out.toString() + p).trim().length > max) break
            out.append(p)
        }
        if (out.isNotBlank()) return out.toString().trim()
        val cut = clean.take(max)
        return cut.take(maxOf(cut.lastIndexOf(' '), max / 2)).trimEnd(' ', ',', ';', ':') + "…"
    }

    /** Résumé jusqu'à l'épisode ([season], [episode]) exclu ; null si rien ne le précède ou si aucun synopsis n'est connu. */
    fun build(episodes: List<Episode>, season: Int, episode: Int): Recap? {
        val eps = episodes.filter { it.season in 1..season && (it.season < season || it.number < episode) && it.number >= 1 }
            .distinctBy { it.season to it.number }
            .sortedWith(compareBy({ it.season }, { it.number }))
            .map { RecapEpisode(it.season, it.number, it.title.trim(), it.overview.orEmpty().trim()) }
        val last = eps.lastOrNull() ?: return null
        val before = eps.dropLast(1).takeLast(BEFORE).filter { it.text.isNotEmpty() }.map { it.copy(text = firstSentences(it.text, SHORT)) }
        if (last.text.isEmpty() && before.isEmpty()) return null
        return Recap(before, last)
    }
}

/**
 * Repères posés à la main (outil « Marquer », apps/web/src/player/ownMarks.ts) : gardés sur l'appareil par épisode, ils
 * priment au prochain visionnage. Format compact `kind:début:fin;…`. Pur, testé.
 */
object OwnMarks {
    const val PREFIX = "laststream.player.marks."

    fun key(titleId: String, season: Int?, episode: Int?): String = PREFIX + titleId + ":" + (season ?: 0) + ":" + (episode ?: 0)

    fun decode(value: String?): List<SkipSegment> = value.orEmpty().split(';').mapNotNull { part ->
        val p = part.split(':')
        val kind = SkipKind.entries.firstOrNull { it.name == p.getOrNull(0) } ?: return@mapNotNull null
        val a = p.getOrNull(1)?.toDoubleOrNull() ?: return@mapNotNull null
        val b = p.getOrNull(2)?.toDoubleOrNull()?.takeIf { it > a } ?: return@mapNotNull null
        SkipSegment(kind, a, b, own = true)
    }

    /** Garde (ou remplace) le repère de ce type. */
    fun put(value: String?, segment: SkipSegment): String =
        (decode(value).filter { it.kind != segment.kind } + segment.copy(own = true))
            .sortedBy { it.startSec }
            .joinToString(";") { "${it.kind.name}:${round1(it.startSec)}:${round1(it.endSec)}" }

    private fun round1(v: Double) = kotlin.math.round(v * 10) / 10
}

/**
 * Détection des blocages (apps/web/src/player/failover.ts) : une source qui ne démarre pas en 45 s, ou qui reste en
 * mémoire tampon plus de 15 s en pleine lecture, est tenue pour bloquée et on passe à la suivante. Pur, testé.
 */
object StallWatch {
    const val STALL_MS = 15_000L
    const val STARTUP_MS = 45_000L

    /** [sinceMs] : depuis quand la lecture attend (chargement ou tampon), null si elle avance. */
    fun stalled(started: Boolean, sinceMs: Long?, nowMs: Long): Boolean {
        val since = sinceMs ?: return false
        return nowMs - since >= if (started) STALL_MS else STARTUP_MS
    }
}
