package app.laststream.ui.screens.player

/** Réplique d'un sous-titre, en secondes du fichier de sous-titres. */
data class Cue(val start: Double, val end: Double, val text: String)

/** Texte replié pour comparer : minuscules, sans accents (é → e, œ → oe). */
object TextNorm {
    private val map: Map<Char, String> = buildMap {
        fun put(chars: String, base: String) = chars.forEach { put(it, base) }
        put("àáâãäåā", "a"); put("ç", "c"); put("èéêëē", "e"); put("ìíîïī", "i"); put("ñ", "n")
        put("òóôõöøō", "o"); put("ùúûüū", "u"); put("ýÿ", "y"); put("œ", "oe"); put("æ", "ae"); put("ß", "ss")
        put("’‘`´", "'")
    }

    fun fold(text: String): String = buildString(text.length) {
        for (c in text.lowercase()) append(map[c] ?: c.toString())
    }
}

/**
 * Sous-titres en texte (SRT, WebVTT) : lecture, nettoyage, réplique à l'instant donné, citation courte. Port de
 * apps/web/src/player/subs.ts et chapters.ts (cleanText, shortQuote). Fonctions pures, testées.
 */
object SubtitleText {
    private val time = Regex("""(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})""")
    private const val QUOTE_MAX = 70

    /** Lit un fichier SRT ou WebVTT ; les blocs illisibles sont ignorés. Répliques triées par début. */
    fun parse(text: String): List<Cue> {
        val blocks = text.replace("\r\n", "\n").replace('\r', '\n').removePrefix("﻿").split(Regex("\n\\s*\n"))
        return blocks.mapNotNull(::block).sortedBy { it.start }
    }

    private fun block(raw: String): Cue? {
        val lines = raw.trim().lines()
        val at = lines.indexOfFirst { "-->" in it }
        if (at < 0) return null
        val (a, b) = lines[at].split("-->").map { it.trim() }.let { (it.getOrNull(0) ?: "") to (it.getOrNull(1) ?: "") }
        val start = seconds(a) ?: return null
        val end = seconds(b) ?: return null
        val body = lines.drop(at + 1).joinToString("\n").trim()
        return if (end > start && body.isNotEmpty()) Cue(start, end, body) else null
    }

    /** « 01:02:03,456 », « 02:03.456 » → secondes ; null si illisible. */
    fun seconds(text: String): Double? {
        val m = time.find(text) ?: return null
        val (h, mi, s, ms) = m.destructured
        return (h.toIntOrNull() ?: 0) * 3600.0 + mi.toInt() * 60 + s.toInt() + ms.padEnd(3, '0').toInt() / 1000.0
    }

    /** Texte d'une réplique sans balises, tirets de dialogue ni nom de personnage en majuscules, sur une ligne. */
    fun clean(text: String): String = text
        .replace(Regex("<[^>]*>|\\{[^}]*\\}"), "")
        .replace(Regex("\n+"), " ")
        .replace(Regex("(^|\\s)-\\s*"), "$1")
        .replace(Regex("^[A-ZÀ-Ý][A-ZÀ-Ý .'-]{1,20}:\\s*"), "")
        .replace(Regex("\\s+"), " ")
        .trim()

    /** Une réplique qui n'en est pas une : description sonore ([Musique], (rires)), notes de musique, vide. */
    fun isSoundOnly(text: String): Boolean =
        clean(text).replace(Regex("[♪♫#*]"), "").replace(Regex("\\[[^]]*]|\\([^)]*\\)"), "").trim().length < 2

    /** Citation courte, coupée au dernier mot avant 70 caractères. */
    fun shortQuote(text: String): String {
        val t = clean(text).replace(Regex("\\[[^]]*]|\\([^)]*\\)"), "").replace(Regex("[♪♫]"), "").replace(Regex("\\s+"), " ").trim()
        if (t.length <= QUOTE_MAX) return t
        val cut = t.take(QUOTE_MAX)
        val sp = cut.lastIndexOf(' ')
        return (if (sp > 30) cut.take(sp) else cut).trimEnd(' ', ',', ';', ':', '.', '!', '?', '-') + "…"
    }

    /** Réplique affichée à l'heure [fileTime] du fichier de sous-titres (recherche dichotomique). */
    fun at(cues: List<Cue>, fileTime: Double): Cue? {
        var lo = 0
        var hi = cues.size - 1
        var found: Cue? = null
        while (lo <= hi) {
            val mid = (lo + hi) / 2
            val c = cues[mid]
            if (c.start <= fileTime) { if (fileTime < c.end) found = c; lo = mid + 1 } else hi = mid - 1
        }
        return found ?: cues.getOrNull(hi)?.takeIf { fileTime >= it.start && fileTime < it.end }
    }
}

/**
 * Synchro des sous-titres (apps/web/src/player/subsync.ts) : heure vidéo = heure du sous-titre × vitesse + décalage. Le
 * moteur applique les mêmes valeurs (`sub-delay`, `sub-speed`) à ses propres sous-titres. Pur, testé.
 */
object SubSync {
    /** 23,976 i/s. */
    const val FILM = 24000.0 / 1001.0

    /** Rapport pour un sous-titre minuté à 25 i/s sur une vidéo à 23,976 i/s. */
    const val PAL_TO_FILM = 25.0 / FILM

    /** Pas des boutons de décalage (s). */
    const val STEP = 0.1

    fun subtitleTime(videoTime: Double, offset: Double, rate: Double): Double = (videoTime - offset) / (if (rate > 0) rate else 1.0)

    fun videoTime(cueTime: Double, offset: Double, rate: Double): Double = cueTime * (if (rate > 0) rate else 1.0) + offset

    /** Décalage qui fait apparaître la réplique commençant à [cueStart] à l'instant [now] de la vidéo. */
    fun offsetToAlign(cueStart: Double, now: Double, rate: Double): Double = round3(now - cueStart * (if (rate > 0) rate else 1.0))

    /** Décalage ajusté d'un pas, arrondi au dixième, borné à ±10 min. */
    fun nudge(offset: Double, steps: Int): Double = round3((kotlin.math.round((offset + steps * STEP) * 10) / 10.0).coerceIn(-600.0, 600.0))

    /** « +1,5 s », « −0,3 s », « 0 s ». */
    fun label(offset: Double, french: Boolean): String {
        if (kotlin.math.abs(offset) < 0.05) return "0 s"
        val v = kotlin.math.round(kotlin.math.abs(offset) * 10) / 10.0
        val n = (if (v % 1.0 == 0.0) v.toLong().toString() else v.toString()).let { if (french) it.replace('.', ',') else it }
        return (if (offset > 0) "+" else "−") + n + " s"
    }

    private fun round3(v: Double) = kotlin.math.round(v * 1000) / 1000.0
}
