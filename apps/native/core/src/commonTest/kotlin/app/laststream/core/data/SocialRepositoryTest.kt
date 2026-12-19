package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.SocialFixtures
import app.laststream.core.api.ApiException
import app.laststream.core.model.*
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** API sociale et salons réels : routes, en-têtes du profil agissant, corps envoyés et traduction des réponses. */
class SocialRepositoryTest {
    private val server = FakeServer().also { Fixtures.account(it); SocialFixtures.install(it) }

    private suspend fun graph() = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    @Test
    fun lesAppelsSociauxPortentLeProfilAgissant() = runTest {
        val g = graph()
        g.social.refresh()
        val req = server.last(HttpMethod.Get, "/user/social/friends")
        assertEquals("p1", req.headers["x-profile-id"])
        val snap = g.social.friends.value
        assertEquals("Camille", snap.friends.single().displayName)
        assertEquals("Matrix", snap.friends.single().watching?.title?.title)
        assertTrue(snap.household.single().household)
        assertEquals(MyStatus.Online, g.social.me.value?.status)
    }

    @Test
    fun ajouterUnAmiEnvoieLeHandleNormalise() = runTest {
        val g = graph()
        assertFalse(g.social.addFriend(" Hugo # m4xp ").getOrThrow())
        assertEquals("""{"handle":"Hugo#M4XP"}""", server.last(HttpMethod.Post, "/user/social/requests").body)
        val e = assertIs<ApiException>(g.social.addFriend("Hugo").exceptionOrNull())
        assertEquals("invalid_handle", e.code)
    }

    @Test
    fun leStatutPersonnaliseEstPoseEtEfface() = runTest {
        val g = graph()
        g.social.refresh()
        assertTrue(g.social.setCustomStatus(CustomStatus("🍿", "Soirée SF", 5)).isSuccess)
        assertEquals("""{"customStatus":{"emoji":"🍿","text":"Soirée SF","expiresAt":5}}""", server.last(HttpMethod.Put, "/user/social/profile").body)
        assertEquals("Soirée SF", g.social.me.value?.custom?.text)
        assertTrue(g.social.setCustomStatus(CustomStatus("", "Seul", null)).isSuccess)
        assertEquals("""{"customStatus":{"text":"Seul"}}""", server.last(HttpMethod.Put, "/user/social/profile").body)
        assertTrue(g.social.setCustomStatus(null).isSuccess)
        assertEquals("""{"customStatus":null}""", server.last(HttpMethod.Put, "/user/social/profile").body)
        assertNull(g.social.me.value?.custom)
    }

    @Test
    fun sansProfilRienNeChargeEtLesLecturesEchouent() = runTest {
        val g = testGraph(server)
        g.social.refresh()
        assertNull(g.social.me.value)
        assertTrue(runCatching { g.social.activity() }.isFailure)
    }

    @Test
    fun lesConversationsDeGroupeEtDirectes() = runTest {
        val convs = graph().social.messages.conversations()
        assertEquals(listOf("Camille", "Ciné du jeudi"), convs.map { it.title })
        assertEquals("f1", convs[0].peerPid)
        assertTrue(convs[1].group)
        assertEquals(1, convs[0].unread)
        assertFalse(convs[0].last!!.mine)
    }

    @Test
    fun lActiviteIgnoreLesGenresInconnus() = runTest {
        val a = graph().social.activity()
        assertEquals(listOf(ActivityKind.Rated), a.map { it.kind })
        assertEquals(4.5, a.single().rating)
        val w = graph().social.homeWatching().single()
        assertTrue(w.live)
        assertEquals(MediaType.Series, w.title.type)
        val r = graph().social.homeRecommendations().single()
        assertEquals("Culte" to "Inception", r.word to r.title.title)
        val p = graph().social.profileOf("f1")
        assertEquals(12, p.hoursWatched)
        assertEquals("https://image.tmdb.org/t/p/w1280/b.jpg", p.bannerUrl)
    }

    @Test
    fun creerUnSalonOmetLesChampsInconnus() = runTest {
        val g = graph()
        g.party.createRoom(NewParty(TitleSummary("603", MediaType.Movie, "Matrix", posterUrl = "https://image.tmdb.org/t/p/w500/p.jpg"))).getOrThrow()
        assertEquals(
            """{"profileId":"p1","visibility":"private","title":"Matrix","poster":"/p.jpg","media":{"type":"movie","tmdbId":603}}""",
            server.last(HttpMethod.Post, "/party").body,
        )
        val rooms = g.party.publicRooms()
        assertEquals("p1", server.last(HttpMethod.Get, "/party").query["profileId"])
        assertEquals("Camille", rooms.single().host)
        assertTrue(rooms.single().hasRoom)
    }

    @Test
    fun laSoireeOuverteRendSonSalon() = runTest {
        val e = graph().social.evenings
        assertEquals(SocialFixtures.ROOM_ID, e.openEvening("e1").getOrThrow())
        val list = e.evenings(EveningScope.Upcoming)
        assertEquals(1, list.single().going)
        assertEquals("upcoming", server.last(HttpMethod.Get, "/user/social/evenings").query["scope"])
    }
}
