package app.laststream.core.model

/**
 * Logique de l'accueil TV (apps/web/src/ui/tvHub.ts, data/shows.ts) : ce qui passe sur chaque chaîne, programme à la une,
 * soirée (première et deuxième partie), avancement. Pure : l'heure (`now`, en secondes) et le décalage horaire local
 * (`offsetMin`) sont passés en paramètre.
 */
object TvGuideRules {
    private const val HERO_MIN_LEFT_SEC = 20 * 60
    private const val PRIME_MIN_OVERLAP_SEC = 20 * 60
    private const val SECOND_PART_MIN_SEC = 15 * 60
    private val RICH = Regex("film|s[ée]rie|t[ée]l[ée]film|divertissement|jeu|sport", RegexOption.IGNORE_CASE)
    private val FILLER = Regex(
        "^(no data|m[ée]t[ée]o|publicit|programmes? de la nuit|t[ée]l[ée]-?achat|bande-annonce|ma[iî]tre|le (?:19|20)h|jt|journal|info|flash)",
        RegexOption.IGNORE_CASE,
    )
    /** Chaînes d'information et parlementaires (LCP, BFM TV, CNews, LCI, franceinfo) : pas de soirée à proposer. */
    private val NEWS_NUMS = setOf(13, 15, 16, 26, 27)

    /** Programmes de chaque identifiant du guide, triés par début. */
    fun byChannel(programs: List<EpgProgram>): Map<String, List<EpgProgram>> =
        programs.groupBy { it.channelId }.mapValues { (_, l) -> l.sortedBy { it.start } }

    /** Programme en cours et suivant de chaque chaîne (chaînes sans programme en cours écartées), dans l'ordre des chaînes. */
    fun nowOnChannels(guide: TvGuide, now: Long): List<NowOnChannel> {
        val by = byChannel(guide.programs)
        return guide.channels.mapNotNull { ch ->
            val progs = by[ch.epgId].orEmpty()
            val cur = progs.firstOrNull { it.start <= now && now < it.stop } ?: return@mapNotNull null
            NowOnChannel(ch, cur, progs.firstOrNull { it.start >= cur.stop })
        }
    }

    private fun isGoodHero(x: NowOnChannel, now: Long) =
        x.channel.streams.isNotEmpty() && x.current.stop - now >= HERO_MIN_LEFT_SEC && !x.current.icon.isNullOrBlank()

    private fun firstNine(x: NowOnChannel) = (x.channel.num ?: 99) <= 9

    /**
     * Programme mis en avant : un film, une série ou un divertissement avec image et au moins 20 min à voir sur les neuf
     * premiers numéros, sinon n'importe quel programme illustré, sinon la première chaîne lisible.
     */
    fun pickHero(items: List<NowOnChannel>, now: Long): NowOnChannel? =
        items.firstOrNull { isGoodHero(it, now) && RICH.containsMatchIn(it.current.category) && firstNine(it) }
            ?: items.firstOrNull { isGoodHero(it, now) && firstNine(it) }
            ?: items.firstOrNull { isGoodHero(it, now) }
            ?: items.firstOrNull { it.channel.streams.isNotEmpty() }

    /** Avancement d'un programme, de 0 à 1. */
    fun progress(start: Long, stop: Long, now: Long): Float =
        ((now - start).toFloat() / (stop - start).coerceAtLeast(1)).coerceIn(0f, 1f)

    /** Soirée à proposer : celle du jour, ou celle du lendemain après 23 h. */
    fun evening(now: Long, offsetMin: Int): TvEvening {
        val late = TvTime.hourOf(now, offsetMin) >= 23
        return TvEvening(late, TvTime.localDate(if (late) now + 86_400 else now, offsetMin))
    }

    private fun touchesDate(p: EpgProgram, date: String, offsetMin: Int) =
        TvTime.localDate(p.start, offsetMin) == date || TvTime.localDate(p.stop - 1, offsetMin) == date

    private fun skipForPrime(p: EpgProgram, ch: TvChannel?): Boolean =
        ch == null || FILLER.containsMatchIn(p.title.trim()) || (ch.num != null && ch.num in NEWS_NUMS)

    /**
     * Le programme de la soirée de chaque chaîne : celui qui occupe le plus de temps entre 20 h 45 et 22 h 45 le jour
     * [date], hors météo, journaux et programmes de nuit, au moins 20 minutes. Un programme par chaîne, dans l'ordre des
     * numéros.
     */
    fun primeTime(guide: TvGuide, date: String, offsetMin: Int): List<TvAiring> {
        val from = TvTime.localEpoch(date, 20, 45, offsetMin) ?: return emptyList()
        val to = from + 2 * 3600
        val chOf = guide.channels.associateBy { it.epgId }
        val best = LinkedHashMap<String, Pair<TvAiring, Long>>()
        for (p in guide.programs) {
            val ch = chOf[p.channelId]
            if (!touchesDate(p, date, offsetMin) || skipForPrime(p, ch) || ch == null) continue
            val overlap = minOf(p.stop, to) - maxOf(p.start, from)
            if (overlap < PRIME_MIN_OVERLAP_SEC) continue
            val cur = best[ch.epgId]
            if (cur == null || overlap > cur.second) best[ch.epgId] = TvAiring(ch, p) to overlap
        }
        return best.values.map { it.first }.sortedWith(compareBy({ it.channel.num ?: 99 }, { it.program.start }))
    }

    /**
     * Suite de la soirée (tvHub.ts `secondPart`) : le premier programme d'au moins 15 minutes de chaque chaîne qui commence
     * après la première partie (à une minute près), avant 0 h 45.
     */
    fun secondPart(guide: TvGuide, prime: List<TvAiring>, date: String, offsetMin: Int): List<TvAiring> {
        val end = TvTime.localEpoch(date, 0, 45, offsetMin, dayShift = 1) ?: return emptyList()
        val firstStop = prime.associate { it.channel.epgId to it.program.stop }
        val by = byChannel(guide.programs)
        return guide.channels.mapNotNull { ch ->
            val after = firstStop[ch.epgId] ?: return@mapNotNull null
            by[ch.epgId].orEmpty()
                .firstOrNull { it.start >= after - 60 && it.start < end && it.stop - it.start >= SECOND_PART_MIN_SEC }
                ?.let { TvAiring(ch, it) }
        }
    }
}
