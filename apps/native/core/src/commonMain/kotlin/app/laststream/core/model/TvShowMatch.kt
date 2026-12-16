package app.laststream.core.model

/**
 * Rapprochement des titres du guide avec les émissions TMDB (apps/web/src/data/shows.ts `programKeys`, `titleMatches`,
 * `airingsFor`, `matchKnown`) et classement des émissions du moment (showsApi.ts `rankShow`).
 */
object TvShowMatch {
    private val BRACKETS = Regex("\\([^)]*\\)|\\[[^\\]]*\\]")
    private val SEASON = Regex("\\b(?:s|saison|season)\\s*\\d+\\s*(?:e|ep|episode|épisode)?\\s*\\d*\\b", RegexOption.IGNORE_CASE)
    private val EPISODE = Regex("\\b(?:épisode|episode|ep\\.?)\\s*\\d+(?:\\s*/\\s*\\d+)?", RegexOption.IGNORE_CASE)
    private val NOISE = Regex("\\b(?:inédit|inedit|rediffusion|replay|en direct)\\b", RegexOption.IGNORE_CASE)
    private val HEAD_SPLIT = Regex("\\s[:\\-–—]\\s|:\\s|\\s[-–—]\\s")
    private const val STRICT_BELOW = 5
    private const val TYPO_FROM = 10

    /** Variantes normalisées d'un titre de programme : sans saison, épisode, parenthèses, « inédit »… ; titre complet et première partie. */
    fun programKeys(raw: String): List<String> {
        val full = raw.replace(BRACKETS, " ").replace(SEASON, " ").replace(EPISODE, " ").replace(NOISE, " ")
        val head = full.split(HEAD_SPLIT).firstOrNull() ?: full
        return listOf(TvText.titleKey(full), TvText.titleKey(head)).filter { it.isNotEmpty() }.distinct()
    }

    /** Distance d'édition bornée à 2 (0, 1 ou 2 = « plus d'une lettre »). */
    internal fun distance(a: String, b: String): Int {
        if (a == b) return 0
        if (kotlin.math.abs(a.length - b.length) > 1) return 2
        var i = 0
        while (i < a.length && i < b.length && a[i] == b[i]) i++
        if (a.length == b.length) return if (a.drop(i + 1) == b.drop(i + 1)) 1 else 2
        val (long, short) = if (a.length > b.length) a to b else b to a
        return if (long.drop(i + 1) == short.drop(i)) 1 else 2
    }

    private fun keyMatches(p: String, n: String): Boolean = when {
        p == n -> true
        n.length < STRICT_BELOW -> false
        p.startsWith("$n ") -> true
        else -> n.length >= TYPO_FROM && p.length >= TYPO_FROM && distance(p, n) <= 1
    }

    /** Le titre de programme [program] correspond-il à l'émission [show] (ou à un de ses [aliases]) ? */
    fun titleMatches(program: String, show: String, aliases: List<String> = emptyList()): Boolean {
        val progs = programKeys(program)
        if (progs.isEmpty()) return false
        val names = (listOf(show) + aliases).map(TvText::titleKey).filter { it.isNotEmpty() }
        return names.any { n -> progs.any { p -> keyMatches(p, n) } }
    }

    /** Diffusions d'une émission au guide : en cours et à venir, de la plus proche à la plus lointaine. */
    fun airingsFor(name: String, guide: TvGuide, now: Long): List<TvAiring> {
        val chOf = guide.channels.associateBy { it.epgId }
        return guide.programs.asSequence()
            .filter { it.stop > now && titleMatches(it.title, name) }
            .mapNotNull { p -> chOf[p.channelId]?.let { TvAiring(it, p) } }
            .sortedWith(compareBy({ it.program.start }, { it.channel.num ?: 99 }))
            .toList()
    }

    /** Émission connue dont le nom correspond au titre de programme, ou null. */
    fun matchKnown(title: String, known: List<TvShow>): TvShow? = known.firstOrNull { titleMatches(title, it.name) }

    /** Rang d'affichage : en direct, puis diffusions à venir (la plus proche d'abord), puis le reste par popularité. */
    fun rankKey(s: TvShow, now: Long): Double {
        if (s.airings.any { it.program.start <= now && now < it.program.stop }) return 0.0
        val first = s.airings.firstOrNull() ?: return 2e9 - s.popularity
        return (first.program.start - now + 1).toDouble()
    }

    /** Émissions triées par [rankKey], puis popularité. */
    fun sortShows(shows: List<TvShow>, now: Long): List<TvShow> =
        shows.sortedWith(compareBy<TvShow> { rankKey(it, now) }.thenByDescending { it.popularity })
}
