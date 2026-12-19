package app.laststream.core.model.faces

/** Titre lu, pour choisir le wiki et AniList : nom anglais, nom d'origine, studios et chaînes, nature du titre. */
data class CharTitle(
    val key: String,
    val english: String,
    val original: String = "",
    val companies: List<String> = emptyList(),
    val animated: Boolean = false,
    val anime: Boolean = false,
)

/** Personnage d'AniList : ses noms (complet, natif, variantes) et l'adresse de son image. */
data class AniCharacter(val names: List<String>, val image: String?)

/**
 * Noms des personnages et choix de leurs images de référence (web : faces/charRefs.ts, LAST-1719) : calculs purs, sans
 * réseau. Les requêtes (wikis Fandom, AniList) sont dans core/data/CharRefs.kt.
 */
object CharNames {
    /** Images par personnage au plus venues du wiki (ou d'AniList). */
    const val MAX_WIKI_IMAGES = 6

    private val ROLE_NOTE = Regex(
        """\s*[(\[](?:voice|voix|voz|voce|stimme|uncredited|non crédité|archive footage)[^)\]]*[)\]]""",
        RegexOption.IGNORE_CASE,
    )
    private val SPLIT = Regex("""\s+/\s+|\s*;\s*""")
    private val NOT_A_CHARACTER = Regex("^(himself|herself|self|narrator|narrateur|additional voices?)$", RegexOption.IGNORE_CASE)
    private val STOP = setOf("the", "and", "der", "les", "des")
    private val TITLE_NOISE = setOf("part", "movie", "film", "season", "chapter")
    private val WIKI_NAME = Regex("^[a-z0-9-]{2,40}$")
    private val NOT_A_PAGE = Regex("""\bVol\b|/|^Category:""", RegexOption.IGNORE_CASE)
    private val GALLERY = Regex("/Gallery$", RegexOption.IGNORE_CASE)
    private val IMAGE_FILE = Regex("""\.(jpe?g|png|webp)$""", RegexOption.IGNORE_CASE)
    private val SKIP_FILE = Regex("""logo|icon|symbol|signature|flag|\bmap\b|title card|poster|cover|vol[ _]\d|\.svg$|\.gif$""", RegexOption.IGNORE_CASE)

    /** Wikis Fandom des grands studios ; sinon on essaie le nom du titre (avatar.fandom.com…). */
    private val STUDIO_WIKIS: List<Pair<Regex, String>> = listOf(
        Regex("marvel", RegexOption.IGNORE_CASE) to "marvel",
        Regex("pixar", RegexOption.IGNORE_CASE) to "pixar",
        Regex("dreamworks", RegexOption.IGNORE_CASE) to "dreamworks",
        Regex("ghibli", RegexOption.IGNORE_CASE) to "ghibli",
        Regex("lucasfilm", RegexOption.IGNORE_CASE) to "starwars",
        Regex("""\bdc\b|dc comics|dc entertainment|dc studios""", RegexOption.IGNORE_CASE) to "dc",
        Regex("disney", RegexOption.IGNORE_CASE) to "disney",
        Regex("nickelodeon", RegexOption.IGNORE_CASE) to "nickelodeon",
        Regex("cartoon network", RegexOption.IGNORE_CASE) to "cartoonnetwork",
        Regex("sony pictures animation", RegexOption.IGNORE_CASE) to "sonypicturesanimation",
    )

    private const val ACCENTED = "àáâãäåāăąçćčďèéêëēĕėęěìíîïĩīĭįñńňòóôõöøōŏőŕřśšşťùúûüũūŭůűųýÿźżž"
    private const val PLAIN = "aaaaaaaaacccdeeeeeeeeeiiiiiiiinnnooooooooorrssstuuuuuuuuuuyyzzz"

    /** « Aang (voice) » → « Aang » ; « Ben Grimm / The Thing » → les deux noms à chercher. */
    fun characterNames(role: String): List<String> =
        role.replace(ROLE_NOTE, "").trim().split(SPLIT).map { it.trim() }.filter { it.length > 1 && !NOT_A_CHARACTER.matches(it) }

    /** Minuscules sans accents. */
    fun fold(s: String): String = buildString(s.length) {
        for (c in s.lowercase()) {
            val i = ACCENTED.indexOf(c)
            append(if (i >= 0) PLAIN[i] else c)
        }
    }

    /** Mots significatifs d'un nom (3 lettres et plus), sans accents. */
    fun tokens(s: String): List<String> = fold(s).split(Regex("[^a-z0-9]+")).filter { it.length >= 3 && it !in STOP }

    /** Même personnage : tous les mots du nom le plus court se retrouvent dans l'autre (ordre japonais nom-prénom compris). */
    fun sameName(a: String, b: String): Boolean {
        val ta = tokens(a)
        val tb = tokens(b)
        if (ta.isEmpty() || tb.isEmpty()) return a.isNotBlank() && fold(a).trim() == fold(b).trim()
        val (short, long) = if (ta.size <= tb.size) ta to tb else tb to ta
        return short.all { it in long }
    }

    /** Wikis à essayer pour un titre, du plus probable au moins probable (5 au plus). */
    fun wikiCandidates(info: CharTitle): List<String> {
        val words = tokens(info.english).filter { it !in TITLE_NOISE }
        val studios = STUDIO_WIKIS.filter { (re, _) -> info.companies.any { re.containsMatchIn(it) } }.map { it.second }.distinct()
        val fromTitle = listOf(words.firstOrNull().orEmpty(), words.take(2).joinToString(""), words.joinToString(""))
        // Grand studio reconnu (Marvel…) : son wiki d'abord ; sinon le titre (avatar.fandom.com plutôt que nickelodeon).
        val major = studios.firstOrNull() in setOf("marvel", "starwars", "dc")
        val ordered = if (major) studios + fromTitle else fromTitle + studios
        return ordered.filter { WIKI_NAME.matches(it) }.distinct().take(5)
    }

    /** Page du personnage parmi les résultats : son nom y figure ; ni le titre lui-même, ni un numéro de comics. */
    fun pickPage(results: List<String>, name: String, title: String): String? {
        val want = tokens(name)
        val titleTokens = tokens(title).joinToString(" ")
        return results.map { it.replace(GALLERY, "") }.firstOrNull { page ->
            val pt = tokens(page)
            !NOT_A_PAGE.containsMatchIn(page) && !(titleTokens.isNotEmpty() && pt.joinToString(" ") == titleTokens) && want.any { it in pt }
        }
    }

    /** Fichiers d'images d'un personnage : image principale de sa page, puis celles qui portent son nom (galerie comprise). */
    fun pickFiles(files: List<String>, main: String?, name: String, page: String, title: String): List<String> {
        val want = (tokens(name) + tokens(page).take(1)).toSet()
        val titleWords = tokens(title)
        val named = files.distinct().filter { f -> IMAGE_FILE.containsMatchIn(f) && !SKIP_FILE.containsMatchIn(f) && tokens(f).any { it in want } }
        // Images tirées de ce titre d'abord (« … from The Fantastic Four First Steps »).
        val sorted = named.sortedByDescending { f -> tokens(f).let { t -> titleWords.count { it in t } } }
        val out = if (main != null) listOf(main) + sorted.filter { it != main } else sorted
        return out.take(MAX_WIKI_IMAGES)
    }

    /** Image AniList du personnage dont le nom correspond (nom complet, natif ou variantes). */
    fun anilistImage(nodes: List<AniCharacter>, names: List<String>): String? = nodes.firstNotNullOfOrNull { n ->
        val url = n.image
        val match = names.any { want -> n.names.any { sameName(want, it) } }
        url.takeIf { match && it != null && it.startsWith("https://s4.anilist.co/") && !it.endsWith("default.jpg") }
    }

    /** Nom affiché d'un personnage : ses noms réunis (« Ben Grimm / The Thing »). */
    fun display(names: List<String>): String = names.joinToString(" / ")

    /** Clé d'un personnage : identifiant TMDB du comédien et noms (deux-points : jamais un identifiant de personne). */
    fun key(personId: String, names: List<String>): String = personId + ":" + names.joinToString("/")

    /** La clé désigne un personnage (et non un comédien). */
    fun isKey(id: String): Boolean = ':' in id
}
