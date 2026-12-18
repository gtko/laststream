package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.FollowKind
import app.laststream.core.model.FollowedItem
import app.laststream.core.model.Profile
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RealFollowRepositoryTest {
    @Test
    fun stubSansSuiviNiEcriture() = runTest {
        val repo = RealFollowRepository()
        repo.setFollowing(FollowKind.Series, "1399", "Le Trône de fer", following = true)
        assertFalse(repo.isFollowing(FollowKind.Series, "1399"))
        assertTrue(repo.list().isEmpty())
    }

    private suspend fun repo(server: FakeServer, withProfile: Boolean = true): RealFollowRepository {
        val graph = testGraph(server).also { it.auth.signIn("alice", "secret") }
        val state = ProfileState(InMemorySettings())
        if (withProfile) state.activate(Profile("p1", "Alice"), null)
        return RealFollowRepository(graph.api, state)
    }

    @Test
    fun listeLesSuivisEtIgnoreLesLignesIncompletes() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get, "/user/profiles/p1/follows",
            """{"items":[{"type":"series","tmdbId":1399,"title":"Le Trône de fer","poster":"https://p/g.jpg"},
              {"type":"person","tmdbId":6384,"title":"Keanu Reeves"},{"type":"movie","tmdbId":null,"title":"Sans id"},
              {"type":"autre","tmdbId":1,"title":"Inconnu"}]}""",
        )
        val repo = repo(server)
        assertEquals(
            listOf(FollowedItem(FollowKind.Series, "1399", "Le Trône de fer", "https://p/g.jpg"), FollowedItem(FollowKind.Person, "6384", "Keanu Reeves")),
            repo.list(),
        )
        assertTrue(repo.isFollowing(FollowKind.Person, "6384"))
        assertFalse(repo.isFollowing(FollowKind.Movie, "6384"))
    }

    @Test
    fun suivreEtNePlusSuivre() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/follows/.*") { Reply(204) }
        server.on(HttpMethod.Delete, "/user/profiles/p1/follows/.*") { Reply(204) }
        val repo = repo(server)
        repo.setFollowing(FollowKind.Movie, "603", "Matrix", following = true)
        val put = server.last(HttpMethod.Put, "/user/profiles/p1/follows/movie/603")
        assertEquals("""{"title":"Matrix","notify":false}""", put.body)
        assertEquals("Bearer tok-1", put.headers["authorization"])
        repo.setFollowing(FollowKind.Series, "1399", "GoT", following = false)
        assertEquals(1, server.count(HttpMethod.Delete, "/user/profiles/p1/follows/series/1399"))
    }

    @Test
    fun titreVideOuTropLongEstCorrigeAvantEnvoi() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/follows/.*") { Reply(204) }
        val repo = repo(server)
        repo.setFollowing(FollowKind.Movie, "603", "   ", following = true)
        assertEquals("""{"title":"603","notify":false}""", server.last(HttpMethod.Put, "/user/profiles/p1/follows/movie/603").body)
        repo.setFollowing(FollowKind.Movie, "604", "x".repeat(300), following = true)
        assertEquals("""{"title":"${"x".repeat(200)}","notify":false}""", server.last(HttpMethod.Put, "/user/profiles/p1/follows/movie/604").body)
    }

    @Test
    fun ecritureSansProfilEtRefusServeur() = runTest {
        val server = FakeServer().also(Fixtures::account)
        assertFailsWith<ApiException> { repo(server, withProfile = false).setFollowing(FollowKind.Movie, "1", "X", true) }
        server.on(HttpMethod.Put, "/user/profiles/p1/follows/.*") { Reply(400, """{"error":"invalid_body"}""") }
        assertFailsWith<ApiException> { repo(server).setFollowing(FollowKind.Movie, "1", "X", true) }
        assertTrue(repo(server, withProfile = false).list().isEmpty())
    }
}
