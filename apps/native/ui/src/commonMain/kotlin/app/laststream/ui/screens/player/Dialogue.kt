package app.laststream.ui.screens.player

/** Répliques d'une piste et leur calage sur la vidéo (position = début × [rate] + [offset]). */
data class DialogSource(val cues: List<Cue>, val offset: Double = 0.0, val rate: Double = 1.0, val lang: String = "")

/** Réplique trouvée : position dans la vidéo, texte nettoyé, score, langue. */
data class DialogHit(val time: Double, val text: String, val score: Int, val lang: String)

/**
 * Recherche dans les dialogues (touche D, apps/web/src/player/dialogFind.ts) : chaque mot cherché doit commencer un mot de
 * la réplique (sans accents ni casse) ; la phrase entière vaut un bonus. Un même moment trouvé dans deux langues n'apparaît
 * qu'une fois. Fonctions pures, testées.
 */
object DialogSearch {
    /** Deux résultats à moins de cet écart (s) sont le même moment. */
    const val SAME_MOMENT = 4.0
    private val split = Regex("[^\\p{L}\\p{N}]+")

    private fun words(text: String): List<String> = TextNorm.fold(text).split(split).filter { it.isNotEmpty() }

    /** Score d'une réplique pour les mots [query] (0 : pas trouvée). */
    fun score(text: String, query: List<String>, phrase: String): Int {
        if (query.isEmpty()) return 0
        val w = words(text)
        var total = 0
        for (q in query) {
            total += when {
                w.any { it == q } -> 2
                w.any { it.startsWith(q) } -> 1
                else -> return 0
            }
        }
        val folded = TextNorm.fold(SubtitleText.clean(text))
        return total + if (query.size > 1 && phrase in folded) 3 else 0
    }

    fun find(sources: List<DialogSource>, query: String, limit: Int = 8): List<DialogHit> {
        val q = words(query)
        if (q.isEmpty() || q.joinToString("").length < 2) return emptyList()
        val phrase = q.joinToString(" ")
        val all = sources.flatMap { src ->
            src.cues.asSequence().filter { !SubtitleText.isSoundOnly(it.text) }.mapNotNull { c ->
                val s = score(c.text, q, phrase)
                if (s == 0) null else DialogHit(SubSync.videoTime(c.start, src.offset, src.rate).coerceAtLeast(0.0), SubtitleText.clean(c.text), s, src.lang)
            }.toList()
        }.sortedWith(compareByDescending<DialogHit> { it.score }.thenBy { it.time })
        val out = mutableListOf<DialogHit>()
        for (h in all) {
            if (out.any { kotlin.math.abs(it.time - h.time) < SAME_MOMENT }) continue
            out += h
            if (out.size >= limit) break
        }
        return out
    }
}

/** Ligne de karaoké : mots, nombre de mots déjà dits, part du mot en cours (0 à 1), traduction dessous. */
data class KaraokeLine(val words: List<String>, val lit: Int, val partial: Float, val translation: String?)

/**
 * Sous-titres karaoké, mode simple sans apprentissage automatique (apps/web/src/player/sessionKaraoke.ts, sans l'alignement
 * sur la voix) : les mots s'allument au fil de la réplique, au prorata de leur longueur, et la réplique de la seconde
 * langue au même instant s'affiche dessous (traduction tirée d'un second sous-titre, aucune traduction automatique).
 */
object Karaoke {
    /** Part de la réplique où le dernier mot s'allume (les sous-titres restent affichés un peu après la fin de la phrase). */
    private const val SPOKEN = 0.85

    fun line(main: DialogSource, translation: DialogSource?, videoTime: Double): KaraokeLine? {
        val cue = SubtitleText.at(main.cues, SubSync.subtitleTime(videoTime, main.offset, main.rate)) ?: return null
        val words = SubtitleText.clean(cue.text).split(' ').filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        val fileTime = SubSync.subtitleTime(videoTime, main.offset, main.rate)
        val (lit, partial) = progress(words, ((fileTime - cue.start) / ((cue.end - cue.start) * SPOKEN)).coerceIn(0.0, 1.0))
        val other = translation?.let { t -> SubtitleText.at(t.cues, SubSync.subtitleTime(videoTime, t.offset, t.rate)) }
        return KaraokeLine(words, lit, partial, other?.let { SubtitleText.clean(it.text) }?.takeIf { it.isNotEmpty() })
    }

    /** Mots allumés pour une avancée [f] (0 à 1) de la phrase, chaque mot pesant sa longueur + 1. */
    fun progress(words: List<String>, f: Double): Pair<Int, Float> {
        val weights = words.map { it.length + 1.0 }
        val total = weights.sum()
        var acc = 0.0
        for ((i, w) in weights.withIndex()) {
            val next = acc + w
            if (f * total < next) return i to ((f * total - acc) / w).toFloat().coerceIn(0f, 1f)
            acc = next
        }
        return words.size to 0f
    }
}
