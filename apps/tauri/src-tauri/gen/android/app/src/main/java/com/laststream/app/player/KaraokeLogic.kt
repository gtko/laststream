package com.laststream.app.player

import org.json.JSONArray
import org.json.JSONObject

/**
 * Réplique karaoké envoyée par la page : heures dans le temps du fichier de sous-titres (avant le décalage du lecteur), mots
 * affichés dans l'ordre et, pour chacun, début et fin (`times`, 2 valeurs par mot). `precise` : calée sur la voix par le modèle
 * (sinon répartition approchée en attendant).
 */
data class KaraokeCue(
    val start: Double, val end: Double, val words: List<String>, val times: DoubleArray, val precise: Boolean,
    /** Couleur de chaque mot (numéro dans [KaraokeLogic.PALETTE], un par personnage) ; null : réglage coupé. */
    val colors: IntArray? = null,
) {
    override fun equals(other: Any?): Boolean = other is KaraokeCue && start == other.start && end == other.end && words == other.words &&
        times.contentEquals(other.times) && precise == other.precise && colors.contentEquals(other.colors)
    override fun hashCode(): Int = ((start.hashCode() * 31 + words.hashCode()) * 31 + times.contentHashCode()) * 31 + colors.contentHashCode()
}

/** Bulle du mot touché : sens (déjà mis en forme par la page), traduction de la réplique, état de l'ajout au carnet. */
data class KaraokeWordInfo(val cue: Int, val word: Int, val title: String, val lang: String, val senses: List<String>, val note: String, val added: Boolean, val busy: Boolean)

/**
 * Karaoké du lecteur natif (LAST-1729), partie sans Android : lecture des répliques envoyées par la page, réplique affichée à
 * un instant, état de chaque mot, texte et plages des mots, mot touché. Le calage des mots se fait dans la page, sur l'appareil ;
 * le natif dessine la réplique lui-même (libVLC n'affiche plus ce sous-titre pendant le karaoké).
 */
object KaraokeLogic {
    /** Un mot reste « en cours » jusqu'au début du suivant, 0,6 s au plus après sa fin (même règle que la page). */
    const val HOLD_S = 0.6

    /** Couleurs des personnages, dans l'ordre d'apparition : même palette que la page (karaoke/speakers.ts). */
    val PALETTE = intArrayOf(0xFFFFD84D.toInt(), 0xFF7FD8FF.toInt(), 0xFFFF8FB1.toInt(), 0xFF9DF59A.toInt(), 0xFFC9A7FF.toInt(), 0xFFFFB36B.toInt())

    /** Styles : le mot se remplit de couleur (« sweep »), avec une lueur (« glow »), ou une pastille glisse dessous (« pill »). */
    fun parseStyle(s: String?): String = if (s == "glow" || s == "pill") s else "sweep"

    /** Couleur du mot `i` : celle de son personnage, sinon `fallback`. */
    fun colorOf(cue: KaraokeCue, i: Int, fallback: Int): Int {
        val k = cue.colors?.getOrNull(i) ?: return fallback
        return PALETTE[Math.floorMod(k, PALETTE.size)]
    }

    private fun slots(a: JSONArray?, n: Int): IntArray? {
        if (a == null || a.length() != n) return null
        return IntArray(n) { a.optInt(it, 0) }
    }

    private fun times(a: JSONArray?, n: Int): DoubleArray? {
        if (a == null || a.length() != n * 2) return null
        val out = DoubleArray(n * 2)
        for (i in 0 until n * 2) {
            val v = a.optDouble(i, Double.NaN)
            if (v.isNaN()) return null
            out[i] = v
        }
        return out
    }

    /** Une réplique `{ s, e, w: [mots], t: [début, fin, …], p, k: [couleur de chaque mot] }` ; null si mal formée. */
    fun parseCue(o: JSONObject?): KaraokeCue? {
        if (o == null) return null
        val s = o.optDouble("s", Double.NaN)
        val e = o.optDouble("e", Double.NaN)
        val w = o.optJSONArray("w") ?: return null
        if (s.isNaN() || e.isNaN() || e < s) return null
        val words = (0 until w.length()).map { w.optString(it, "") }.filter { it.isNotEmpty() }
        if (words.isEmpty() || words.size != w.length()) return null
        val t = times(o.optJSONArray("t"), words.size) ?: spread(words.size, s, e)
        return KaraokeCue(s, e, words, t, o.optBoolean("p", false), slots(o.optJSONArray("k"), words.size))
    }

    /**
     * Applique `{ from, cues: [...] }` à la liste : les répliques reçues remplacent celles de mêmes numéros à partir de `from`
     * (0 sans `from` : liste complète). Une réplique illisible garde l'ancienne.
     */
    fun applyPatch(current: List<KaraokeCue>, o: JSONObject): List<KaraokeCue> {
        val a = o.optJSONArray("cues") ?: return current
        val from = o.optInt("from", 0).coerceAtLeast(0)
        val full = !o.has("from")
        val out = if (full) ArrayList<KaraokeCue>(a.length()) else ArrayList(current)
        for (i in 0 until a.length()) {
            val c = parseCue(a.optJSONObject(i))
            val idx = from + i
            if (full) { if (c != null) out.add(c); continue }
            if (c == null) continue
            if (idx < out.size) out[idx] = c else if (idx == out.size) out.add(c)
        }
        return out
    }

    /** Mots répartis à parts égales sur la réplique (en attendant le calage). */
    fun spread(n: Int, start: Double, end: Double): DoubleArray {
        val out = DoubleArray(n * 2)
        val step = (end - start).coerceAtLeast(0.0) / n
        for (i in 0 until n) { out[2 * i] = start + i * step; out[2 * i + 1] = start + (i + 1) * step }
        return out
    }

    /** Numéro de la réplique affichée à l'instant `t` (temps du fichier de sous-titres), -1 si aucune. Liste triée par début. */
    fun cueAt(cues: List<KaraokeCue>, t: Double): Int {
        var lo = 0
        var hi = cues.size - 1
        var best = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (cues[mid].start <= t) { best = mid; lo = mid + 1 } else hi = mid - 1
        }
        // Répliques qui se chevauchent : la dernière commencée qui dure encore.
        var i = best
        while (i >= 0 && i >= best - 3) { if (t < cues[i].end) return i; i-- }
        return -1
    }

    /** État des mots à `t` : -1 passé, 0 à venir, sinon progression ]0, 1] du mot en cours. */
    fun wordStates(times: DoubleArray, t: Double): DoubleArray {
        val n = times.size / 2
        val out = DoubleArray(n)
        for (i in 0 until n) {
            val a = times[2 * i]
            val b = if (i + 1 < n) maxOf(times[2 * i + 1], minOf(times[2 * i + 2], times[2 * i + 1] + HOLD_S)) else times[2 * i + 1]
            out[i] = when {
                t >= b -> -1.0
                t >= a -> ((t - a) / maxOf(0.05, b - a)).coerceIn(0.001, 1.0)
                else -> 0.0
            }
        }
        return out
    }

    /** Texte affiché (mots séparés d'une espace) et plage [début, fin[ de chaque mot dans ce texte. */
    fun layout(words: List<String>): Pair<String, IntArray> {
        val sb = StringBuilder()
        val ranges = IntArray(words.size * 2)
        words.forEachIndexed { i, w ->
            if (i > 0) sb.append(' ')
            ranges[2 * i] = sb.length
            sb.append(w)
            ranges[2 * i + 1] = sb.length
        }
        return sb.toString() to ranges
    }

    /** Mot qui contient le caractère `offset`, -1 si c'est une espace ou hors du texte. */
    fun wordAt(ranges: IntArray, offset: Int): Int {
        for (i in 0 until ranges.size / 2) if (offset >= ranges[2 * i] && offset < ranges[2 * i + 1]) return i
        return -1
    }

    /** Heure du fichier de sous-titres à l'heure de lecture `position` : le décalage du lecteur avance ou retarde le texte. */
    fun subtitleTime(position: Double, delayMs: Long): Double = position - delayMs / 1000.0

    /** `{ cue, word, title, lang, senses[], note, added, busy }` ; null si illisible. */
    fun parseWordInfo(o: JSONObject): KaraokeWordInfo? {
        if (!o.has("cue") || !o.has("word")) return null
        val a = o.optJSONArray("senses")
        val senses = if (a == null) emptyList() else (0 until a.length()).map { a.optString(it, "") }.filter { it.isNotBlank() }.take(4)
        return KaraokeWordInfo(
            o.optInt("cue", -1), o.optInt("word", -1), o.optString("title", ""), o.optString("lang", ""), senses,
            o.optString("note", ""), o.optBoolean("added", false), o.optBoolean("busy", false),
        )
    }
}

/**
 * Heure de lecture lissée pour l'animation : libVLC ne donne `time` que par paliers ; entre deux paliers on avance au rythme de la
 * lecture, 0,5 s au plus, sans jamais revenir en arrière de moins de 0,3 s (un palier un peu en retard ne fait pas sauter les mots).
 */
class KaraokeClock {
    private var raw = Double.NaN
    private var at = 0L
    private var shown = 0.0

    fun now(rawSec: Double, playing: Boolean, rate: Double, nowMs: Long): Double {
        if (rawSec != raw) { raw = rawSec; at = nowMs }
        val t = if (playing) raw + minOf(0.5, (nowMs - at) / 1000.0) * rate else raw
        // Recul : un saut volontaire (> 0,3 s) passe, un petit recul est ignoré.
        shown = if (t >= shown || shown - t > 0.3) t else shown
        return shown
    }
}
