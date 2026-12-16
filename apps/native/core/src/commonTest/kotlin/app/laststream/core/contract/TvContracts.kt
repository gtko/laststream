package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamPlatform
import app.laststream.core.repo.StreamingRepository
import app.laststream.core.repo.TvRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

// Contrats des espaces TV et Streaming (core.repo/TvRepositories.kt), exécutés sur la démo et sur l'API réelle (faux serveur).

abstract class TvRepositoryContract {
    abstract suspend fun ready(): TvRepository

    @Test
    fun leGuideNeDonneQueDesProgrammesDeSesChaines() = runTest {
        val g = ready().guide()
        assertTrue(g.channels.isNotEmpty())
        val ids = g.channels.map { it.epgId }.toSet()
        assertTrue(g.programs.all { it.channelId in ids && it.stop > it.start }, "programme hors guide : ${g.programs}")
    }

    @Test
    fun lesChainesSontUniquesEtNumeroteesUneFois() = runTest {
        val all = ready().channels()
        assertEquals(all.map { it.id }.distinct(), all.map { it.id })
        val nums = all.mapNotNull { it.num }
        assertEquals(nums.distinct(), nums)
    }

    @Test
    fun lesProgrammesDemandesSontDansLaFenetre() = runTest {
        val repo = ready()
        val g = repo.guide()
        val ch = g.channels.first()
        val from = g.programs.minOf { it.start }
        val to = from + 6 * 3600
        val progs = repo.programs(listOf(ch.epgId), from, to)
        assertTrue(progs.all { it.channelId == ch.epgId && it.stop > from && it.start < to }, "hors fenêtre : $progs")
        assertTrue(repo.programs(emptyList(), from, to).isEmpty())
    }

    @Test
    fun leReplayEstPrisParmiLesEmissions() = runTest {
        val repo = ready()
        val shows = repo.shows()
        assertEquals(shows.map { it.id }.distinct(), shows.map { it.id })
        val replay = repo.replay(shows)
        assertTrue(replay.size <= 12)
        assertTrue(replay.all { r -> r.replay != null && shows.any { it.id == r.id } })
    }
}

abstract class StreamingRepositoryContract {
    /** Dépôt d'un profil adulte ouvert, sur un serveur où le flag « youtube-twitch » est actif. */
    abstract suspend fun ready(): StreamingRepository
    /** Chaîne YouTube dont le serveur connaît des vidéos. */
    abstract val youtube: FollowedChannel

    @Test
    fun suivreMetEnTeteEtNePlusSuivreRetire() = runTest {
        val repo = ready()
        repo.refresh()
        assertTrue(repo.enabled.value)
        assertTrue(repo.follow(youtube).getOrThrow())
        assertEquals(youtube.id, repo.channels.value.first().id)
        repo.unfollow(youtube.p, youtube.id)
        assertTrue(repo.channels.value.none { it.id == youtube.id })
    }

    @Test
    fun lesNouveautesViennentDesChainesSuivies() = runTest {
        val repo = ready()
        repo.refresh()
        repo.follow(youtube)
        val ids = repo.channels.value.filter { it.p == StreamPlatform.YOUTUBE }.map { it.id }.toSet()
        val feed = repo.feed()
        assertTrue(feed.videos.isNotEmpty() && feed.videos.all { it.channelId in ids }, "${feed.videos}")
        val page = repo.videos(0)
        assertEquals(page.videos.map { it.id }.distinct(), page.videos.map { it.id })
        assertTrue(page.videos.all { it.channelId in ids })
    }

    @Test
    fun aRegarderPlusTardBascule() = runTest {
        val repo = ready()
        val v = LaterVideo("dQw4w9WgXcQ", "Titre", "Chaîne")
        val before = repo.later.value.any { it.id == v.id }
        assertEquals(!before, repo.toggleLater(v).getOrThrow())
        assertEquals(!before, repo.later.value.any { it.id == v.id })
        assertEquals(before, repo.toggleLater(v).getOrThrow())
    }

    @Test
    fun laCocheVuSeRelit() = runTest {
        val repo = ready()
        repo.markSeen("dQw4w9WgXcQ", true)
        assertTrue("dQw4w9WgXcQ" in repo.seen.value)
        repo.markSeen("dQw4w9WgXcQ", false)
        assertFalse("dQw4w9WgXcQ" in repo.seen.value)
        repo.markSeen("pas-un-id", true)
        assertFalse("pas-un-id" in repo.seen.value)
    }

    @Test
    fun laDecouverteRespecteLaPlateforme() = runTest {
        val repo = ready()
        val hits = repo.discover(StreamPlatform.TWITCH)
        assertNotNull(hits)
        assertTrue(hits.all { it.platform == StreamPlatform.TWITCH })
        assertTrue(repo.searchChannels("Blender", StreamPlatform.YOUTUBE).all { it.platform == StreamPlatform.YOUTUBE })
    }
}

private const val CFG = "/${Fixtures.CONFIG}"
private val NOW_SEC = Fixtures.NOW / 1000

/** Faux catalogue TV (lt/tv/channels, lt/tv/epg, discover, watch/providers), sur le compte de Fixtures. */
object TvServer {
    const val CHANNELS = """[
      {"id":"freetv:tf1","name":"TF1","logo":"https://img.test/tf1.png","source":"freetv","cat":"general","url":"https://cdn.test/tf1.m3u8","sig":"s1","epgId":"TF1.fr"},
      {"id":"freetv:france2","name":"France 2","source":"freetv","url":"https://cdn.test/f2.m3u8","alternatives":[{"url":"https://alt.test/f2.m3u8","sig":"s2"}],"epgId":"France2.fr"},
      {"id":"pluto:films","name":"Pluto Films","source":"pluto","fast":true,"url":"https://pluto.test/films.m3u8","reliability":"low"},
      {"name":"Sans identifiant","url":"https://cdn.test/x.m3u8"}
    ]"""

    fun epg(ids: List<String>, from: Long, to: Long): String {
        val items = ids.flatMap { id ->
            (0 until 48).map { i -> NOW_SEC - 7200 + i * 3600L }.filter { it < to && it + 3600 > from }.map { s ->
                """{"channelId":"$id","start":$s,"stop":${s + 3600},"title":"Quotidien","icon":"https://img.test/q.jpg","category":"Divertissement"}"""
            }
        }
        return items.joinToString(",", "[", "]")
    }

    const val DISCOVER = """{"page":1,"results":[
      {"id":5001,"name":"Quotidien","poster_path":"/q.jpg","backdrop_path":"/qb.jpg","overview":"Talk-show","popularity":50.0},
      {"id":5002,"name":"Sans affiche","poster_path":null},
      {"id":5003,"name":"Koh-Lanta","poster_path":"/k.jpg","popularity":80.0}]}"""

    const val PROVIDERS = """{"id":5001,"results":{"BE":{"link":"x","free":[{"provider_name":"Auvio","logo_path":"/auvio.png"}]}}}"""

    fun install(s: FakeServer) {
        Fixtures.account(s)
        s.json(HttpMethod.Get, "$CFG/lt/tv/channels", CHANNELS)
        s.on(HttpMethod.Get, "$CFG/lt/tv/epg") { r ->
            Reply(body = epg(r.query["ids"].orEmpty().split(",").filter { it.isNotBlank() }, r.query.getValue("from").toLong(), r.query.getValue("to").toLong()))
        }
        s.json(HttpMethod.Get, "$CFG/lt/tmdb/discover/tv", DISCOVER)
        s.json(HttpMethod.Get, "$CFG/lt/tmdb/tv/\\d+/watch/providers", """{"results":{}}""")
        s.json(HttpMethod.Get, "$CFG/lt/tmdb/tv/5001/watch/providers", PROVIDERS)
    }
}

/** Faux serveur des chaînes YouTube / Twitch (flags, réglages du profil, lt/channels/…). */
object StreamingServer {
    const val YT = "UCSMOQeBJ2RAnuFungnQOxLg"
    const val FEED = """{"videos":[
      {"id":"aqz-KE-bpKQ","title":"Big Buck Bunny","channelId":"$YT","channel":"Blender","published":"2026-12-15T08:00:00Z","thumb":"https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg","views":1200},
      {"title":"Sans identifiant"}],
      "lives":[{"login":"demo_streamer","channel":"Démo","title":"Live","viewers":12,"startedAt":"2026-12-15T09:00:00Z","thumb":"http://non-https.test/x.jpg"}],
      "twitch":true}"""
    const val VIDEOS = """{"videos":[{"id":"aqz-KE-bpKQ","title":"Big Buck Bunny","channelId":"$YT","channel":"Blender"},{"id":"eRsGyueVLvQ","title":"Sintel","channelId":"$YT","channel":"Blender"}],"more":true}"""
    const val UPCOMING = """{"items":[{"platform":"tw","id":"slot","channelId":"demo_streamer","channel":"Démo","title":"Phare","start":"2026-12-16T19:00:00Z"},{"platform":"yt","id":"Y-rmzh0PI3c","channelId":"$YT","channel":"Blender","title":"Première","start":"2026-12-15T20:00:00Z","premiere":true},{"id":"sans-debut"}]}"""
    const val BROWSE = """{"hits":[{"platform":"tw","id":"demo_streamer","name":"Démo","live":true,"avatar":"https://img.test/a.png"},{"platform":"tw","id":"autre"}]}"""
    const val SEARCH = """{"hits":[{"platform":"yt","id":"$YT","name":"Blender","meta":"1 M d’abonnés"}]}"""

    fun install(s: FakeServer, flags: String = """{"chaines":true}""") {
        Fixtures.account(s)
        s.json(HttpMethod.Get, "/flags", flags)
        s.on(HttpMethod.Put, "/user/profiles/p1/settings") { Reply(204) }
        s.json(HttpMethod.Get, "$CFG/lt/channels/feed", FEED)
        s.json(HttpMethod.Get, "$CFG/lt/channels/videos", VIDEOS)
        s.json(HttpMethod.Get, "$CFG/lt/channels/upcoming", UPCOMING)
        s.json(HttpMethod.Get, "$CFG/lt/channels/browse", BROWSE)
        s.json(HttpMethod.Get, "$CFG/lt/channels/search", SEARCH)
    }
}

/** Graphe réel connecté au profil p1 sur un faux serveur préparé par [install]. */
suspend fun signedGraph(server: FakeServer, install: (FakeServer) -> Unit) = testGraph(server.also(install)).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

class DemoTvContractTest : TvRepositoryContract() {
    override suspend fun ready() = DemoGraph().tv
}

class RealTvContractTest : TvRepositoryContract() {
    override suspend fun ready() = signedGraph(FakeServer()) { TvServer.install(it) }.tv
}

class DemoStreamingContractTest : StreamingRepositoryContract() {
    override suspend fun ready() = DemoGraph().streaming
    override val youtube = FollowedChannel(StreamPlatform.YOUTUBE, StreamingServer.YT, "Blender")
}

class RealStreamingContractTest : StreamingRepositoryContract() {
    override suspend fun ready() = signedGraph(FakeServer()) { StreamingServer.install(it) }.streaming
    override val youtube = FollowedChannel(StreamPlatform.YOUTUBE, StreamingServer.YT, "Blender")
}
