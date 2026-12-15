package app.laststream.core.props

import app.laststream.core.model.EpgProgram
import app.laststream.core.model.NowOnChannel
import app.laststream.core.model.TvAiring
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvGuideRules
import app.laststream.core.model.TvRank
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvShowMatch
import app.laststream.core.model.TvStream
import app.laststream.core.model.TvText
import app.laststream.core.model.TvTime
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés de la logique TV du cœur (TvTime, TvText, TvRank, TvGuideRules, TvShowMatch). */
class TvPropertyTest {
    /** De 1900 à 2200, en secondes. */
    private val instant = Arb.long(-2_208_988_800L, 7_258_118_400L)
    private val offset = Arb.int(-14 * 60, 14 * 60)
    private val names = listOf("TF1", "France 2", "France 3", "Canal+", "France 5", "M6", "Arte", "C8", "W9", "TMC", "France 3 Alpes", "Pluto Films", "Nature")

    private val channel = arbitrary {
        val name = Arb.element(names).bind()
        TvChannel(
            id = Arb.element("freetv", "pluto", "samsung", "iptvorg").bind() + ":" + name.lowercase().replace(" ", "") + Arb.int(0..3).bind(),
            name = name,
            source = Arb.element("freetv", "pluto", "samsung", "iptvorg", "autre").bind(),
            fast = Arb.boolean().bind(),
            unreliable = Arb.boolean().bind(),
            streams = if (Arb.boolean().bind()) listOf(TvStream("https://cdn.test/$name.m3u8")) else emptyList(),
        )
    }

    @Test
    fun tvTimeRelitLaDateEtLHeure() = runTest {
        checkAll(PROPS, instant, offset) { sec, off ->
            val date = TvTime.localDate(sec, off)
            assertEquals(TvTime.localDay(sec, off), TvTime.dayOf(date))
            val hhmm = TvTime.hhmm(sec, off)
            val h = hhmm.take(2).toInt()
            val m = hhmm.takeLast(2).toInt()
            assertEquals(TvTime.hourOf(sec, off), h)
            val back = TvTime.localEpoch(date, h, m, off)!!
            assertTrue(sec - back in 0 until 60, "$sec → $date $hhmm → $back")
        }
    }

    @Test
    fun tvTimeJoursConsecutifs() = runTest {
        checkAll(PROPS, Arb.long(-100_000L, 100_000L)) { day ->
            val a = TvTime.dateOfDay(day)
            val b = TvTime.dateOfDay(day + 1)
            assertTrue(a < b, "$a puis $b")
            assertEquals(day, TvTime.dayOf(a))
        }
    }

    @Test
    fun tvTextNormNeGardeQueLettresEtChiffres() = runTest {
        checkAll(PROPS, Arb.string(0..30)) { s ->
            val n = TvText.norm(s)
            assertTrue(n.all { it in 'a'..'z' || it in '0'..'9' }, n)
            assertEquals(n, TvText.norm(n))
            val f = TvText.fold(s)
            assertEquals(f, TvText.fold(f))
            assertTrue(!f.startsWith(" ") && !f.endsWith(" ") && "  " !in f)
            assertEquals(TvText.deaccent(s).length, s.length)
            assertTrue(TvText.titleKey(s).length <= f.length)
        }
    }

    @Test
    fun tvRankGardeToutesLesChainesEtNumeroteUneFois() = runTest {
        checkAll(PROPS, Arb.list(channel, 0..14), Arb.element("FR", "fr", "BE", "US")) { all, cc ->
            val ranked = TvRank.rank(all, cc)
            assertEquals(all.map { it.id }.sorted(), ranked.map { it.id }.sorted())
            val nums = ranked.mapNotNull { it.num }
            assertEquals(nums.distinct(), nums, "numéro en double")
            val head = ranked.takeWhile { it.num != null }.mapNotNull { it.num }
            assertTrue(ranked.drop(head.size).none { it.num != null }, "numérotées hors tête")
            val main = TvRank.mainChannels(ranked, cc)
            assertTrue(main.size <= maxOf(27, 25))
            assertTrue(TvRank.sourceLabel(all.firstOrNull()?.source ?: "x").isNotEmpty())
        }
    }

    private fun programs(start: Long, lens: List<Int>, id: String): List<EpgProgram> {
        var t = start
        return lens.mapIndexed { i, l -> EpgProgram(id, t, t + l * 60L, "Programme $i", icon = "https://img.test/$i.jpg", category = "Film").also { t += l * 60L } }
    }

    @Test
    fun tvGuideRulesUnSeulProgrammeEnCoursParChaine() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(5..180), 1..12), Arb.long(0L, 2_000_000_000L), Arb.int(0..900)) { lens, start, after ->
            val ch = TvChannel("c1", "TF1", num = 1, streams = listOf(TvStream("u")))
            val progs = programs(start, lens, "c1")
            val now = start + after * 60L
            val guide = TvGuide(listOf(ch), progs.shuffled())
            val on = TvGuideRules.nowOnChannels(guide, now)
            val expected = progs.firstOrNull { it.start <= now && now < it.stop }
            assertEquals(expected, on.firstOrNull()?.current)
            on.firstOrNull()?.next?.let { assertEquals(on.first().current.stop, it.start) }
            assertEquals(progs, TvGuideRules.byChannel(guide.programs)["c1"])
            if (expected != null) assertEquals(ch, TvGuideRules.pickHero(on, now)?.channel)
            val p = TvGuideRules.progress(start, start + lens.sum() * 60L, now)
            assertTrue(p in 0f..1f)
        }
    }

    @Test
    fun tvGuideRulesSoireeDuJourOuDuLendemain() = runTest {
        checkAll(PROPS, instant, offset) { now, off ->
            val e = TvGuideRules.evening(now, off)
            val today = TvTime.localDate(now, off)
            assertEquals(e.late, TvTime.hourOf(now, off) >= 23)
            assertEquals(if (e.late) TvTime.dayOf(today)!! + 1 else TvTime.dayOf(today), TvTime.dayOf(e.date))
        }
    }

    @Test
    fun tvGuideRulesPremierePartieUneParChaine() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(10..150), 1..14), offset) { lens, off ->
            val date = "2026-12-15"
            val from = TvTime.localEpoch(date, 18, 0, off)!!
            val chans = listOf(TvChannel("a", "TF1", num = 1), TvChannel("b", "France 2", num = 2))
            val guide = TvGuide(chans, programs(from, lens, "a") + programs(from + 600, lens.reversed(), "b"))
            val prime = TvGuideRules.primeTime(guide, date, off)
            assertEquals(prime.map { it.channel.id }.distinct(), prime.map { it.channel.id })
            val second = TvGuideRules.secondPart(guide, prime, date, off)
            second.forEach { s -> assertTrue(s.program.start >= prime.first { it.channel.id == s.channel.id }.program.stop - 60) }
        }
    }

    @Test
    fun tvShowMatchUnTitreCorrespondASaPropreEmission() = runTest {
        checkAll(PROPS, Arb.element("Koh-Lanta", "Quotidien", "La France a un incroyable talent", "Top Chef", "C à vous", "Des chiffres et des lettres"), Arb.int(1..20)) { name, ep ->
            assertTrue(TvShowMatch.titleMatches("$name - Épisode $ep", name), name)
            assertTrue(TvShowMatch.titleMatches("$name (inédit)", name))
            assertTrue(TvShowMatch.programKeys(name).isNotEmpty())
            val show = TvShow("1", name)
            assertEquals(show, TvShowMatch.matchKnown("$name : saison $ep", listOf(TvShow("0", "Autre chose"), show)))
        }
    }

    @Test
    fun tvShowMatchDistanceEtTri() = runTest {
        checkAll(PROPS, Arb.string(0..12), Arb.string(0..12), Arb.list(Arb.long(-5_000L, 5_000L), 0..8)) { a, b, starts ->
            assertEquals(0, TvShowMatch.distance(a, a))
            assertEquals(TvShowMatch.distance(a, b), TvShowMatch.distance(b, a))
            val ch = TvChannel("c", "C")
            val shows = starts.mapIndexed { i, s -> TvShow("$i", "S$i", popularity = i.toDouble(), airings = listOf(TvAiring(ch, EpgProgram("c", s, s + 600, "S$i")))) }
            val sorted = TvShowMatch.sortShows(shows, 0)
            val keys = sorted.map { TvShowMatch.rankKey(it, 0) }
            assertEquals(keys.sorted(), keys)
            val guide = TvGuide(listOf(ch), shows.flatMap { s -> s.airings.map { it.program } })
            val airings = TvShowMatch.airingsFor("S0", guide, 0)
            assertTrue(airings.all { it.program.stop > 0 && it.program.title == "S0" })
            assertTrue(TvGuideRules.pickHero(emptyList<NowOnChannel>(), 0) == null)
        }
    }
}
