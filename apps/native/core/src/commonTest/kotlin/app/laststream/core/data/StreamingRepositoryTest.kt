package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.contract.StreamingServer
import app.laststream.core.contract.signedGraph
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamPlatform
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Espace Streaming réel : flag, réglages du profil, copie sur l'appareil, appels lt/channels (channels.ts). */
class StreamingRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"
    private val yt = FollowedChannel(StreamPlatform.YOUTUBE, StreamingServer.YT, "Blender")
    private val tw = FollowedChannel(StreamPlatform.TWITCH, "Demo_Streamer", "Démo")

    @Test
    fun sansRouteFlagsToutEstCoupe() = runTest {
        val repo = signedGraph(FakeServer()) { StreamingServer.install(it); it.on(HttpMethod.Get, "/flags") { Reply(404, "{}") } }.streaming
        repo.refresh()
        assertFalse(repo.enabled.value)
    }

    @Test
    fun unProfilEnfantNaPasLeStreaming() = runTest {
        val kid = Fixtures.PROFILES.replaceFirst("\"isKid\":false", "\"isKid\":true")
        val g = signedGraph(FakeServer()) { StreamingServer.install(it); it.json(HttpMethod.Get, "/user/profiles", kid) }
        g.streaming.refresh()
        assertFalse(g.streaming.enabled.value)
    }

    @Test
    fun lesListesDuProfilSontRelues() = runTest {
        val settings = """{"settings":{"channels":[{"p":"yt","id":"${StreamingServer.YT}","n":"Blender"},{"p":"tw","id":"BAD LOGIN","n":"x"}],
            "channelsLater":[{"id":"dQw4w9WgXcQ","t":"Titre","c":"Chaîne"}],"channelsSeen":"aqz-KE-bpKQeRsGyueVLvQ"}}"""
        val local = InMemorySettings()
        val s = FakeServer()
        StreamingServer.install(s)
        s.json(HttpMethod.Get, "/user/profiles/p1/settings", settings)
        val g = testGraph(s, local)
        g.auth.signIn("alice", "secret")
        g.auth.selectProfile("p1")
        g.streaming.refresh()
        assertTrue(g.streaming.enabled.value)
        assertEquals(listOf(yt), g.streaming.channels.value)
        assertEquals(listOf("dQw4w9WgXcQ"), g.streaming.later.value.map { it.id })
        assertEquals(setOf("aqz-KE-bpKQ", "eRsGyueVLvQ"), g.streaming.seen.value)
        assertTrue(local.get("laststream.channels.p1").orEmpty().contains(StreamingServer.YT))
        assertEquals("aqz-KE-bpKQeRsGyueVLvQ", local.get("laststream.channelsSeen.p1"))
    }

    @Test
    fun suivreEnvoieLaListeAuCompte() = runTest {
        val s = FakeServer()
        val repo = signedGraph(s) { StreamingServer.install(it) }.streaming
        assertTrue(repo.follow(yt).getOrThrow())
        assertTrue(repo.follow(tw).getOrThrow())
        val body = s.last(HttpMethod.Put, "/user/profiles/p1/settings").body.orEmpty()
        assertTrue(body.startsWith("""{"channels":[{"p":"tw","id":"demo_streamer""""), body)
        repo.unfollow(StreamPlatform.TWITCH, "demo_streamer")
        assertEquals(listOf(yt), repo.channels.value)
    }

    @Test
    fun lesNouveautesEnvoientLesIdentifiantsParPlateforme() = runTest {
        val s = FakeServer()
        val repo = signedGraph(s) { StreamingServer.install(it) }.streaming
        assertTrue(repo.feed().videos.isEmpty())
        assertTrue(repo.upcoming().isEmpty())
        assertFalse(repo.videos(0).more)
        assertEquals(0, s.count(HttpMethod.Get, "$cfg/lt/channels/feed"))
        repo.follow(yt)
        repo.follow(tw)
        val feed = repo.feed()
        val q = s.last(HttpMethod.Get, "$cfg/lt/channels/feed").query
        assertEquals(StreamingServer.YT, q["yt"])
        assertEquals("demo_streamer", q["tw"])
        assertEquals(1, feed.videos.size)
        assertNull(feed.lives.single().thumb) // miniature hors https écartée
        assertTrue(feed.twitch)
        assertEquals(2, repo.upcoming().size)
        assertTrue(repo.videos(20).more)
        assertEquals("20", s.last(HttpMethod.Get, "$cfg/lt/channels/videos").query["offset"])
    }

    @Test
    fun decouverteEtRecherche() = runTest {
        val s = FakeServer()
        val repo = signedGraph(s) { StreamingServer.install(it) }.streaming
        assertEquals(listOf("demo_streamer", "autre"), repo.discover(StreamPlatform.TWITCH).map { it.id })
        assertNull(s.last(HttpMethod.Get, "$cfg/lt/channels/browse").query["cat"])
        repo.discover(StreamPlatform.YOUTUBE, "gaming")
        assertEquals("gaming", s.last(HttpMethod.Get, "$cfg/lt/channels/browse").query["cat"])
        assertEquals("Blender", repo.searchChannels("blender", StreamPlatform.YOUTUBE).single().name)
        assertEquals("blender", s.last(HttpMethod.Get, "$cfg/lt/channels/search").query["q"])
    }

    @Test
    fun avatarsDesChainesSuivies() = runTest {
        val s = FakeServer()
        val repo = signedGraph(s) {
            StreamingServer.install(it)
            it.json(
                HttpMethod.Get,
                "$cfg/lt/channels/avatars",
                """{"${StreamingServer.YT}":"https://yt.example/avatar.jpg","demo_streamer":"http://insecure.example/a.jpg","":"https://x.example/b.jpg"}""",
            )
        }.streaming
        assertEquals(emptyMap(), repo.avatars(emptyList()))
        assertEquals(0, s.count(HttpMethod.Get, "$cfg/lt/channels/avatars"))
        val got = repo.avatars(listOf(yt, tw))
        val q = s.last(HttpMethod.Get, "$cfg/lt/channels/avatars").query
        assertEquals(StreamingServer.YT, q["yt"])
        assertEquals("Demo_Streamer", q["tw"])
        assertEquals(mapOf(StreamingServer.YT to "https://yt.example/avatar.jpg"), got)
    }

    @Test
    fun plusTardEtVuSontSynchronises() = runTest {
        val s = FakeServer()
        val local = InMemorySettings()
        s.also { StreamingServer.install(it) }
        val g = testGraph(s, local)
        g.auth.signIn("alice", "secret")
        g.auth.selectProfile("p1")
        assertTrue(g.streaming.toggleLater(LaterVideo("dQw4w9WgXcQ", "T", "C")).getOrThrow())
        assertTrue(s.last(HttpMethod.Put, "/user/profiles/p1/settings").body.orEmpty().startsWith("""{"channelsLater":"""))
        g.streaming.markSeen("dQw4w9WgXcQ", true)
        assertEquals("""{"channelsSeen":"dQw4w9WgXcQ"}""", s.last(HttpMethod.Put, "/user/profiles/p1/settings").body)
        val puts = s.count(HttpMethod.Put, "/user/profiles/p1/settings")
        g.streaming.markSeen("dQw4w9WgXcQ", true) // déjà coché : rien n'est envoyé
        assertEquals(puts, s.count(HttpMethod.Put, "/user/profiles/p1/settings"))
        assertEquals("dQw4w9WgXcQ", local.get("laststream.channelsSeen.p1"))
    }

    @Test
    fun horsLigneLaCopieDeLAppareilReste() = runTest {
        val local = InMemorySettings(mapOf("laststream.channels.p1" to """[{"p":"yt","id":"${StreamingServer.YT}","n":"Blender"}]""", "laststream.channelsSeen.p1" to "abîmé"))
        val s = FakeServer()
        StreamingServer.install(s)
        val g = testGraph(s, local)
        g.auth.signIn("alice", "secret")
        g.auth.selectProfile("p1")
        s.on(HttpMethod.Get, "/user/profiles/p1/settings") { Reply(500, "{}") }
        s.on(HttpMethod.Get, "/flags") { Reply(500, "{}") }
        g.streaming.refresh()
        assertEquals(listOf(yt), g.streaming.channels.value)
        assertTrue(g.streaming.seen.value.isEmpty())
        assertFalse(g.streaming.enabled.value)
    }
}
