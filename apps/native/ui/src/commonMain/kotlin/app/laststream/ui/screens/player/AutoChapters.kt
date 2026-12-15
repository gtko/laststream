package app.laststream.ui.screens.player

import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter

/** Chapitre de la barre : scène numérotée (kind null) ou repère (intro, générique…), titre du fichier, première réplique. */
data class AutoChapter(val start: Double, val end: Double, val kind: SkipKind? = null, val n: Int = 0, val title: String? = null, val quote: String? = null)

/**
 * Chapitres automatiques (apps/web/src/player/chapters.ts, LAST-1737), sans IA ni service : chapitres nommés du fichier
 * quand il en a, sinon silences des sous-titres (une scène change rarement au milieu d'une conversation) ; les repères
 * d'intro et de générique deviennent leurs propres chapitres. Les coupures d'image vues sur l'appareil (web) ne sont pas
 * reprises : seuls les silences servent. Fonctions pures, testées.
 */
object AutoChapters {
    private const val GAP_MIN = 6.0
    private const val GAP_SURE = 30.0
    private const val MIN_PIECE = 5.0

    /** « Chapter 3 », « Chapitre 03 », « 00:12:00 » : titre sans contenu. */
    fun isGenericTitle(title: String): Boolean {
        val t = title.trim().lowercase()
        return t.isEmpty() || Regex("""^(chap(ter|itre)?|kapitel|cap[ií]tulo|capitolo|scene|scène|part|partie)?\s*[#.]?\s*\d+$""").matches(t) ||
            Regex("""^\d{1,2}(:\d{2}){1,2}([.,]\d+)?$""").matches(t)
    }

    /** Nombre de scènes visé : 4 pour un épisode de 22 min, 20 pour un film de 2 h. */
    fun targetCount(duration: Double): Int = (duration / 360).let { kotlin.math.round(it).toInt() }.coerceIn(3, 24)

    private fun minSpacing(duration: Double) = (duration / 40).coerceIn(75.0, 240.0)

    /** Changements de scène possibles (instant, score) tirés des silences entre répliques. */
    fun candidates(cues: List<Cue>): List<Pair<Double, Double>> {
        val dialog = cues.filter { !SubtitleText.isSoundOnly(it.text) }.sortedBy { it.start }
        return dialog.zipWithNext().mapNotNull { (cur, nxt) ->
            val gap = nxt.start - cur.end
            if (gap < GAP_MIN) return@mapNotNull null
            val silence = ((gap - GAP_MIN) / (GAP_SURE - GAP_MIN)).coerceIn(0.0, 1.0)
            // La scène commence un peu avant qu'on parle.
            maxOf(cur.end, nxt.start - minOf(3.0, gap / 2)) to 0.2 + silence * 0.5
        }
    }

    /** Coupures retenues : meilleurs scores d'abord, écartées les unes des autres, au plus [targetCount] − 1. */
    fun pickCuts(cands: List<Pair<Double, Double>>, duration: Double): List<Double> {
        val spacing = minSpacing(duration)
        val kept = mutableListOf<Double>()
        for ((t, _) in cands.sortedByDescending { it.second }) {
            if (kept.size >= targetCount(duration) - 1) break
            if (t < spacing / 2 || t > duration - spacing / 2) continue
            if (kept.any { kotlin.math.abs(it - t) < spacing }) continue
            kept += t
        }
        return kept.sorted()
    }

    fun build(duration: Double, cues: List<Cue>, segments: List<SkipSegment>, named: List<MediaChapter> = emptyList()): List<AutoChapter> {
        if (!(duration > 0)) return emptyList()
        val meaningful = named.filter { !isGenericTitle(it.title) && it.startSec < duration }
        val bounds = if (meaningful.size >= 2) named.map { it.startSec }.filter { it in 0.0..<duration }
        else listOf(0.0) + pickCuts(candidates(cues), duration)
        val pieces = (bounds.distinct().sorted() + duration).zipWithNext().filter { (a, b) -> b - a >= MIN_PIECE }
        var n = 0
        val scenes = pieces.map { (a, b) ->
            val title = named.firstOrNull { kotlin.math.abs(it.startSec - a) < 0.5 }?.title?.takeIf { !isGenericTitle(it) }
            val quote = cues.firstOrNull { it.start >= a && it.start < b && !SubtitleText.isSoundOnly(it.text) }?.let { SubtitleText.shortQuote(it.text) }
            AutoChapter(a, b, n = ++n, title = title, quote = quote)
        }
        return withSegments(scenes, segments.filter { it.kind == SkipKind.Intro || it.kind == SkipKind.Credits || it.kind == SkipKind.Recap }, duration)
    }

    /** Les repères deviennent des chapitres ; les scènes qu'ils recouvrent sont rognées (et renumérotées). */
    private fun withSegments(scenes: List<AutoChapter>, segs: List<SkipSegment>, duration: Double): List<AutoChapter> {
        var out = scenes
        for (s in segs) {
            val a = s.startSec.coerceIn(0.0, duration)
            val b = s.endSec.coerceIn(0.0, duration)
            if (b - a < MIN_PIECE) continue
            out = out.flatMap { c -> cut(c, a, b) } + AutoChapter(a, b, s.kind)
        }
        var n = 0
        return out.sortedBy { it.start }.map { if (it.kind == null) it.copy(n = ++n) else it }
    }

    private fun cut(c: AutoChapter, a: Double, b: Double): List<AutoChapter> {
        if (c.end <= a || c.start >= b) return listOf(c)
        return listOfNotNull(
            c.copy(end = a).takeIf { a - c.start >= MIN_PIECE },
            c.copy(start = b, quote = null).takeIf { c.end - b >= MIN_PIECE },
        )
    }

    /** Début du chapitre suivant ([dir] = 1) ou précédent (−1, ou début du chapitre en cours après 3 s), null sinon. */
    fun jump(chapters: List<AutoChapter>, t: Double, dir: Int): Double? {
        if (dir > 0) return chapters.firstOrNull { it.start > t + 0.5 }?.start
        val cur = chapters.lastOrNull { it.start <= t } ?: return null
        return if (t - cur.start > 3) cur.start else chapters.lastOrNull { it.start < cur.start }?.start ?: cur.start
    }

    /** Repères de la barre : une fine séparation au début de chaque chapitre (sauf le premier). */
    fun marks(chapters: List<AutoChapter>, duration: Double): List<SeekMark> =
        if (duration <= 0) emptyList()
        else chapters.drop(1).map { SeekMark(null, (it.start / duration).toFloat(), (it.start / duration).toFloat()) }
}
