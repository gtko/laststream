package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.contract.TvServer
import app.laststream.core.contract.signedGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Espace TV réel : mêmes appels et mêmes adresses de flux que le web (showsApi.ts, player.ts). */
class TvRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"

    @Test
    fun leCatalogueDemandeLePaysEtLaLangueDuProfil() = runTest {
        val s = FakeServer()
        val tv = signedGraph(s) { TvServer.install(it) }.tv
        val all = tv.channels()
        val q = s.last(HttpMethod.Get, "$cfg/lt/tv/channels").query
        assertEquals("BE", q["country"])
        assertEquals("fra", q["language"])
        assertEquals("500", q["limit"])
        assertEquals(setOf("freetv:tf1", "freetv:france2"), all.take(2).map { it.id }.toSet())
        assertEquals("pluto:films", all.last().id) // FAST et instable : en dernier
        assertTrue(all.single { it.id == "pluto:films" }.unreliable)
    }

    @Test
    fun unFluxSigneSeLitParLeRelaisDuServeur() = runTest {
        val tv = signedGraph(FakeServer()) { TvServer.install(it) }.tv
        val all = tv.channels().associateBy { it.id }
        val tf1 = all.getValue("freetv:tf1").streams.single().url
        assertTrue(tf1.startsWith("${Fixtures.BASE}$cfg/lt/tv/hls?"), tf1)
        assertTrue("u=https%3A%2F%2Fcdn.test%2Ftf1.m3u8" in tf1 && "s=s1" in tf1, tf1)
        val f2 = all.getValue("freetv:france2").streams.map { it.url }
        assertEquals("https://cdn.test/f2.m3u8", f2.first())
        assertTrue(f2[1].contains("/lt/tv/hls?") && f2[1].contains("s=s2"), f2.toString())
    }

    @Test
    fun langueRefuseeOnRedemandeSansElle() = runTest {
        val s = FakeServer()
        val tv = signedGraph(s) { srv ->
            TvServer.install(srv)
            srv.on(HttpMethod.Get, "$cfg/lt/tv/channels") { r -> if (r.query["language"] != null) Reply(400, "{}") else Reply(body = TvServer.CHANNELS) }
        }.tv
        assertEquals(3, tv.channels().size)
        assertNull(s.last(HttpMethod.Get, "$cfg/lt/tv/channels").query["language"])
        assertEquals(2, s.count(HttpMethod.Get, "$cfg/lt/tv/channels"))
    }

    @Test
    fun leGuideEstDemandeParTranchesDeHuitHeuresEtQuaranteChaines() = runTest {
        val s = FakeServer()
        val tv = signedGraph(s) { TvServer.install(it) }.tv
        val ids = (1..45).map { "C$it" }
        val from = Fixtures.NOW / 1000
        val progs = tv.programs(ids, from, from + 10 * 3600)
        val calls = s.requests.filter { it.path == "$cfg/lt/tv/epg" }
        assertEquals(4, calls.size) // 2 tranches × 2 paquets d'identifiants
        assertTrue(calls.all { it.query.getValue("to").toLong() - it.query.getValue("from").toLong() <= 8 * 3600 })
        assertTrue(calls.all { it.query.getValue("ids").split(",").size <= 40 })
        assertEquals(progs.map { it.channelId + it.start }.distinct().size, progs.size)
    }

    @Test
    fun unGuideEnPanneDonneUneListeVide() = runTest {
        val tv = signedGraph(FakeServer()) { srv ->
            TvServer.install(srv)
            srv.on(HttpMethod.Get, "$cfg/lt/tv/epg") { Reply(500, "{}") }
        }.tv
        assertTrue(tv.programs(listOf("TF1.fr"), 0, 3600).isEmpty())
    }

    @Test
    fun lesEmissionsEtLeurReplayGratuit() = runTest {
        val s = FakeServer()
        val tv = signedGraph(s) { TvServer.install(it) }.tv
        val shows = tv.shows()
        assertEquals(listOf("5001", "5003"), shows.map { it.id }) // Quotidien passe au guide : en tête
        assertTrue(shows.first().airings.isNotEmpty())
        val types = s.requests.filter { it.path == "$cfg/lt/tmdb/discover/tv" }.map { it.query["with_type"] ?: it.query["with_genres"] }.toSet()
        assertEquals(setOf("1|3|5|0", "10764|10767|10763"), types)
        val replay = tv.replay(shows)
        assertEquals(listOf("5001"), replay.map { it.id })
        assertEquals("Auvio", replay.single().replay?.name)
    }

    @Test
    fun codeDeLangueSurTroisLettres() {
        assertEquals("fra", RealTvRepository.lang3("fr-BE"))
        assertEquals("eng", RealTvRepository.lang3("EN"))
        assertEquals("xx", RealTvRepository.lang3("xx"))
    }
}
