package app.laststream.core.model

/**
 * Comparaisons de texte du guide (apps/web/src/data/tvRank.ts `normText`, data/shows.ts `foldText`, `titleKey`) :
 * minuscules sans accents. Kotlin commun n'a pas de normalisation Unicode : les lettres latines accentuées sont repliées
 * par table.
 */
object TvText {
    private const val FROM = "àáâãäåāăąçćčďèéêëēėęěìíîïīįıñńňòóôõöøōőœùúûüūůűųýÿžźżśšşťţřŕłğ"
    private const val TO = "aaaaaaaaaccc" + "deeeeeeeeiiiiiiinnnooooooooouuuuuuuuyyzzzsssttrrlg"
    private val ARTICLES = setOf("le", "la", "les", "l", "un", "une", "the", "des")

    /** Une lettre sans accent (« é » → « e », « œ » → « o », « æ » → « a »), en minuscule. */
    private fun foldChar(c: Char): Char {
        val low = c.lowercaseChar()
        if (low == 'æ') return 'a'
        val i = FROM.indexOf(low)
        return if (i >= 0) TO[i] else low
    }

    /** Minuscules sans accents. */
    fun deaccent(s: String): String = buildString(s.length) { s.forEach { append(foldChar(it)) } }

    /** « L'Équipe » → « lequipe » : sans accents ni ponctuation, `&` → « et », `+` → « plus » (tvRank.ts `normText`). */
    fun norm(s: String?): String =
        deaccent(s.orEmpty()).replace("&", " et ").replace("+", "plus").filter { it in 'a'..'z' || it in '0'..'9' }

    /** Minuscules sans accents ni ponctuation, mots séparés par une espace (shows.ts `foldText`). */
    fun fold(s: String?): String =
        deaccent(s.orEmpty()).map { if (it in 'a'..'z' || it in '0'..'9') it else ' ' }.joinToString("").trim().replace(Regex(" +"), " ")

    /** « La France a un incroyable talent » → « france a un incroyable talent » (sans article initial). */
    fun titleKey(s: String?): String {
        val words = fold(s).split(' ').filter { it.isNotEmpty() }.toMutableList()
        while (words.size > 1 && words.first() in ARTICLES) words.removeAt(0)
        return words.joinToString(" ")
    }
}
