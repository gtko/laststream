package app.laststream.core.model

/** Chaîne nationale gratuite : numéro officiel, libellé et noms reconnus (normalisés par [TvText.norm]). */
data class NationalChannel(val num: Int, val label: String, val keys: Set<String>)

/**
 * Pertinence des chaînes (apps/web/src/data/tvRank.ts) : TNT gratuite dans l'ordre officiel d'abord, France 3 régionales,
 * puis popularité de la catégorie ; les chaînes FAST (Pluto TV, Samsung TV Plus) après les autres à pertinence égale, les
 * flux instables en dernier.
 */
object TvRank {
    private fun tnt(num: Int, label: String, vararg keys: String) =
        NationalChannel(num, label, (listOf(label) + keys).map(TvText::norm).toSet())

    /** TNT gratuite française, numéros officiels (et identifiants du guide sans le suffixe pays). */
    val NATIONAL: Map<String, List<NationalChannel>> = mapOf(
        "FR" to listOf(
            tnt(1, "TF1"), tnt(2, "France 2", "France2"), tnt(3, "France 3", "France3"), tnt(4, "Canal+", "canal", "CanalPlus"),
            tnt(5, "France 5", "France5"), tnt(6, "M6"), tnt(7, "Arte", "ARTEFrench"), tnt(8, "C8"), tnt(9, "W9"), tnt(10, "TMC"),
            tnt(11, "TFX"), tnt(12, "NRJ12", "NRJ 12"), tnt(13, "LCP", "LCP Assemblée nationale", "LCP AN"), tnt(14, "France 4", "France4"),
            tnt(15, "BFM TV", "BFMTV"), tnt(16, "CNews"), tnt(17, "CStar", "C Star"), tnt(18, "Gulli"),
            tnt(20, "TF1 Séries Films", "TF1 Series Films", "TF1SeriesFilms"), tnt(21, "L’Équipe", "L Equipe", "LEquipe21"),
            tnt(22, "6ter"), tnt(23, "RMC Story"), tnt(24, "RMC Découverte"), tnt(25, "Chérie 25", "Cherie"), tnt(26, "LCI"),
            tnt(27, "franceinfo", "France Info"),
        ),
    )

    private val CAT_ORDER = listOf(
        "generaliste", "actualites", "divertissement", "cinema", "series", "sport", "jeunesse", "documentaires", "musique",
        "cuisine", "education", "culture", "business", "religion",
    )
    private val SOURCE_ORDER = listOf("freetv", "iptvorg", "samsung", "pluto")
    private const val MAIN_FALLBACK = 25

    /** Entrée nationale d'une chaîne (par nom ou identifiant du guide), ou null. */
    fun nationalEntry(c: TvChannel, country: String): NationalChannel? {
        val table = NATIONAL[country.uppercase()] ?: return null
        val keys = setOf(
            TvText.norm(c.name),
            TvText.norm(c.epgId.replace(Regex("\\.[a-zA-Z]{2}$"), "")),
            TvText.norm(c.id.replace(Regex("^[a-z]+:"), "").replace(Regex("\\.[a-zA-Z]{2}$"), "")),
        ) - ""
        return table.firstOrNull { e -> e.keys.any { it in keys } }
    }

    private fun catRank(c: TvChannel): Int = CAT_ORDER.indexOf(TvText.norm(c.category)).let { if (it < 0) CAT_ORDER.size else it }

    private fun srcRank(c: TvChannel): Int = SOURCE_ORDER.indexOf(TvText.norm(c.source)).let { if (it < 0) SOURCE_ORDER.size else it }

    /** Meilleur flux de chaque numéro national : fiable d'abord, puis par source. */
    private fun bestByNumber(list: List<TvChannel>, entries: List<NationalChannel?>): Map<Int, Int> {
        val best = HashMap<Int, Int>()
        list.forEachIndexed { i, c ->
            val e = entries[i] ?: return@forEachIndexed
            val cur = best[e.num]?.let { list[it] }
            val better = cur == null || (cur.unreliable && !c.unreliable) || (cur.unreliable == c.unreliable && srcRank(c) < srcRank(cur))
            if (better) best[e.num] = i
        }
        return best
    }

    private class Scored(val c: TvChannel, val i: Int, val tier: Double, val low: Int, val num: Int, val cat: Int, val fast: Int, val src: Int)

    /**
     * Classe les chaînes par pertinence et pose `num` sur le meilleur flux de chaque numéro national (les autres n'en ont
     * pas). Tri stable ; les chaînes numérotées restent en tête même si leur flux est instable.
     */
    fun rank(all: List<TvChannel>, country: String): List<TvChannel> {
        val cc = country.uppercase()
        val entries = all.map { nationalEntry(it, cc) }
        val best = bestByNumber(all, entries)
        val scored = all.mapIndexed { i, c ->
            val e = entries[i]
            val isBest = e != null && best[e.num] == i
            val tier = when {
                isBest -> 0.0
                e != null -> 2.5
                cc == "FR" && TvText.norm(c.name).let { it.startsWith("france3") && it.length > "france3".length } -> 1.0
                else -> 3.0
            }
            val ch = c.copy(num = if (isBest) e?.num else null)
            Scored(ch, i, tier, if (c.unreliable) 1 else 0, e?.num ?: 0, catRank(c), if (c.fast) 1 else 0, srcRank(c))
        }
        val order = compareBy<Scored>({ it.low }, { it.tier }, { it.num }, { it.cat }, { it.fast }, { it.src }, { TvText.deaccent(it.c.name) }, { it.i })
        val sorted = scored.sortedWith(order)
        val head = sorted.filter { it.tier == 0.0 }.sortedBy { it.num }
        return (head + sorted.filter { it.tier != 0.0 }).map { it.c }
    }

    /**
     * Chaînes principales du guide (showsApi.ts `mainChannels`) : TNT numérotée dans l'ordre, ou, pour un pays sans table,
     * les 25 premières chaînes classées hors FAST. [ranked] vient de [rank].
     */
    fun mainChannels(ranked: List<TvChannel>, country: String): List<TvChannel> =
        if (NATIONAL[country.uppercase()] == null) ranked.filter { !it.fast }.take(MAIN_FALLBACK)
        else ranked.filter { it.num != null }.sortedBy { it.num }

    /** Libellé d'une source de chaînes gratuites. */
    fun sourceLabel(source: String): String = when (TvText.norm(source)) {
        "pluto" -> "Pluto TV"
        "samsung" -> "Samsung TV Plus"
        "freetv" -> "Free-TV"
        "iptvorg" -> "iptv-org"
        else -> source
    }
}
