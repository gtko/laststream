package app.laststream.core.model

/** Pastille de repli d'une chaîne (tvLogos.ts `LogoBadge`) : initiales, numéro éventuel et teinte HSL stable (0..359). */
data class TvLogoBadge(val text: String, val num: String, val hue: Int)

/**
 * Logos des chaînes TV (port exact de `apps/web/src/data/tvLogos.ts`) : rapprochement par nom nettoyé, alias,
 * identifiant EPG ou numéro TNT dans le catalogue serveur, et pastille de repli déterministe (initiales + numéro +
 * teinte dérivée du nom) quand le logo manque ou échoue au chargement.
 */
object TvLogos {
    private val NOISE = Regex(
        """\b(hd|fhd|uhd|sd|4k|hevc|h264|h265|auto|standard|bas ?debit|low|backup|direct|live|multiplex)\b""",
    )
    private val BRACKETS = Regex("""\([^)]*\)|\[[^\]]*]""")
    private val LEAD_NUM = Regex("""^\s*\d{1,4}\s*[-–.:]\s+""")
    private val COUNTRY_DOT = Regex("""\.[a-z]{2}\b""")
    private val SPACES = Regex("""\s+""")
    private val ID_PREFIX = Regex("""^[a-zA-Z]{2,6}:""")
    private val ID_SUFFIX = Regex("""\.[a-zA-Z]{2}$""")
    private val NON_ALNUM = Regex("""[^a-z0-9]+""")
    private val DIGITS_1_2 = Regex("""^\d{1,2}$""")
    private val URL_RE = Regex("""^(https?://|data:image/)""", RegexOption.IGNORE_CASE)

    /** Alias courants : clé normalisée → clé canonique (appliqués après le nettoyage). */
    private val ALIASES = mapOf(
        "franceinfotv" to "franceinfo",
        "franceinfo" to "franceinfo",
        "cnewstv" to "cnews",
        "lequipetv" to "lequipe",
        "lequipe21" to "lequipe",
        "canalplus" to "canalplus",
        "canal" to "canalplus",
        "arte" to "arte",
        "artefr" to "arte",
        "artefrench" to "arte",
        "nrj" to "nrj12",
        "rmcdecouvertetv" to "rmcdecouverte",
        "tf1seriefilms" to "tf1seriesfilms",
        "tf1series" to "tf1seriesfilms",
        "bfm" to "bfmtv",
        "bfmtvfr" to "bfmtv",
    )

    /** Nom sans parenthèses, qualité, numéro de tête (« 2 - France 2 HD (auto) » → « france 2 »). */
    fun cleanName(name: String?): String {
        var s = TvText.deaccent(name.orEmpty())
        s = BRACKETS.replace(s, " ")
        s = LEAD_NUM.replace(s, "")
        s = COUNTRY_DOT.replace(s, " ")
        s = NOISE.replace(s, " ")
        return SPACES.replace(s, " ").trim()
    }

    private fun tntKeyOf(norm: String): String {
        if (norm.isEmpty()) return ""
        val hit = TvRank.NATIONAL["FR"]?.firstOrNull { norm in it.keys }
        return if (hit != null) "n${hit.num}" else ""
    }

    /** Clé de rapprochement d'un nom : numéro TNT officiel (« n2 ») si la chaîne en fait partie, sinon « k<norm> ». */
    fun logoKey(name: String?): String {
        val norm = TvText.norm(cleanName(name))
        if (norm.isEmpty()) return ""
        val alias = ALIASES[norm] ?: ""
        val tnt = tntKeyOf(norm).ifEmpty { tntKeyOf(alias) }
        if (tnt.isNotEmpty()) return tnt
        return "k${alias.ifEmpty { norm }}"
    }

    /** Clé d'un identifiant de guide (« France2.fr », « fr:TF1.fr ») : sans préfixe ni suffixe de pays. */
    private fun idKey(id: String?): String {
        val raw = id.orEmpty().replace(ID_PREFIX, "").replace(ID_SUFFIX, "")
        return logoKey(raw)
    }

    /** Clés d'une chaîne, de la plus fiable à la moins fiable. */
    private fun keysOf(c: TvChannel): List<String> =
        listOf(logoKey(c.name), idKey(c.epgId), idKey(c.id)).filter { it.isNotEmpty() }.distinct()

    /** Numéro TNT d'une chaîne dont le nom contient celui d'une chaîne officielle (« FR TF1 Direct » portant le n° 1). */
    private fun tntByNumber(c: TvChannel): String {
        val num = c.num ?: return ""
        if (num <= 0) return ""
        val norm = TvText.norm(cleanName(c.name))
        val entry = TvRank.NATIONAL["FR"]?.firstOrNull { it.num == num } ?: return ""
        return if (norm.isNotEmpty() && entry.keys.any { it.length >= 3 && norm.contains(it) }) "n$num" else ""
    }

    fun isUrl(url: String?): Boolean = url != null && URL_RE.containsMatchIn(url)

    /** Index clé → logo à partir des chaînes du catalogue qui en ont un (la première gagne ; https avant http). */
    fun buildLogoIndex(catalog: Iterable<TvChannel>): Map<String, String> {
        val idx = LinkedHashMap<String, String>()
        for (c in catalog) {
            val logo = c.logo ?: continue
            if (!isUrl(logo)) continue
            val isHttps = logo.startsWith("https:", ignoreCase = true)
            for (k in keysOf(c)) {
                val cur = idx[k]
                if (cur == null || (!cur.startsWith("https:", ignoreCase = true) && isHttps)) idx[k] = logo
            }
        }
        return idx
    }

    /** Logo d'une chaîne : le sien, sinon celui du catalogue par nom, identifiant du guide ou numéro TNT ; null si rien. */
    fun findLogo(c: TvChannel, idx: Map<String, String>): String? {
        if (isUrl(c.logo)) return c.logo
        if (idx.isEmpty()) return null
        for (k in keysOf(c)) {
            idx[k]?.let { return it }
        }
        val t = tntByNumber(c)
        return if (t.isNotEmpty()) idx[t] else null
    }

    /** Complète le logo manquant des chaînes à partir de celles du catalogue qui en portent un. */
    fun backfillLogos(channels: List<TvChannel>): List<TvChannel> {
        val idx = buildLogoIndex(channels)
        if (idx.isEmpty()) return channels
        return channels.map { c ->
            if (isUrl(c.logo)) c else findLogo(c, idx)?.let { c.copy(logo = it) } ?: c
        }
    }

    private fun hash(s: String): UInt {
        var h = 5381u
        for (ch in s) h = (h shl 5) + h + ch.code.toUInt()
        return h
    }

    /** Initiales d'un nom : « France 2 » → « F2 », « RMC Découverte » → « RD », « TF1 » → « TF1 », « Arte » → « ART ». */
    fun initials(name: String?): String {
        val words = cleanName(name).split(NON_ALNUM).filter { it.isNotEmpty() }
        if (words.isEmpty()) return "?"
        val first = words.first()
        if (words.size == 1) return first.take(3).uppercase()
        val last = words.last()
        if (words.size > 2 && DIGITS_1_2.matches(last)) return (first.first().toString() + last).uppercase()
        return words.take(3).joinToString("") { it.first().toString() }.uppercase()
    }

    /** Pastille de repli : jamais vide, teinte stable pour un même nom, texte lisible. */
    fun badgeOf(c: TvChannel): TvLogoBadge {
        val base = TvText.norm(cleanName(c.name)).ifEmpty { TvText.norm(c.id) }.ifEmpty { "?" }
        val hue = (hash(base) % 360u).toInt()
        val num = c.num?.takeIf { it > 0 }?.toString().orEmpty()
        return TvLogoBadge(text = initials(c.name), num = num, hue = hue)
    }
}
