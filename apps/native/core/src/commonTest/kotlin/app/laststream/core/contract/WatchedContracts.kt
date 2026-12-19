package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.data.RealFollowRepository
import app.laststream.core.data.RealRatingsSource
import app.laststream.core.data.RealWatchedRepository
import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.demo.DemoGraph
import app.laststream.core.demo.DemoRatingsSource
import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.FollowKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

// Concept 3 — Contrats de la bibliothèque (vu, à voir plus tard, masqués), des suivis et des notes, exécutés sur la démo et
// sur l'implémentation réelle branchée à un faux serveur qui garde l'état comme services/core.

abstract class WatchedRepositoryContract {
    /** Dépôt neuf du profil actif, sans aucune marque. */
    abstract suspend fun ready(): WatchedRepository

    private val matrix = TitleSummary("603", MediaType.Movie, "Matrix")

    @Test
    fun unFilmMarqueVuPuisNonVu() = runTest {
        val repo = ready()
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
        repo.setWatched(MediaType.Movie, "603", watched = true)
        assertTrue(repo.isWatched(MediaType.Movie, "603"))
        assertEquals(listOf("603"), repo.watched().map { it.tmdbId })
        repo.setWatched(MediaType.Movie, "603", watched = false)
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
    }

    @Test
    fun desEpisodesMarquesVusEnLot() = runTest {
        val repo = ready()
        repo.setEpisodesWatched(MediaType.Series, "1399", listOf(EpisodeRef(1, 1), EpisodeRef(1, 2)), watched = true)
        assertTrue(repo.isWatched(MediaType.Series, "1399", EpisodeRef(1, 2)))
        assertFalse(repo.isWatched(MediaType.Series, "1399", EpisodeRef(1, 3)))
    }

    @Test
    fun aVoirPlusTardEtMasquesAjoutentEtRetirent() = runTest {
        val repo = ready()
        repo.setWatchLater(matrix, inList = true)
        assertEquals(listOf("603"), repo.watchLater().map { it.id })
        repo.setWatchLater(matrix, inList = false)
        assertTrue(repo.watchLater().isEmpty())
        repo.setHidden(matrix, hidden = true)
        assertEquals(listOf("603"), repo.hidden().map { it.id })
        repo.setHidden(matrix, hidden = false)
        assertTrue(repo.hidden().isEmpty())
    }
}

abstract class FollowRepositoryContract {
    /** Dépôt neuf du profil actif, sans aucun suivi. */
    abstract suspend fun ready(): FollowRepository

    @Test
    fun suivrePuisNePlusSuivre() = runTest {
        val repo = ready()
        assertFalse(repo.isFollowing(FollowKind.Person, "287"))
        repo.setFollowing(FollowKind.Person, "287", "Brad Pitt", following = true)
        assertTrue(repo.isFollowing(FollowKind.Person, "287"))
        assertEquals(listOf("287"), repo.list().filter { it.kind == FollowKind.Person }.map { it.tmdbId })
        repo.setFollowing(FollowKind.Person, "287", "Brad Pitt", following = false)
        assertFalse(repo.isFollowing(FollowKind.Person, "287"))
    }
}

abstract class RatingsSourceContract {
    abstract suspend fun ready(): RatingsSource

    /** Identifiant d'un titre noté par cette source. */
    abstract val ratedId: String

    @Test
    fun unTitreNoteADesNotesNonVides() = runTest {
        val r = assertNotNull(ready().ratings(MediaType.Movie, ratedId))
        assertFalse(r.isEmpty)
    }
}

// ---------- implémentations ----------

/** Faux `/user/profiles/p1/…` à état : vus, à voir plus tard, masqués et suivis. */
private class UserState(server: FakeServer) {
    private val watched = mutableSetOf<String>()
    private val later = mutableSetOf<String>()
    private val hidden = mutableSetOf<String>()
    private val follows = mutableSetOf<String>()
    private val base = "/user/profiles/p1"

    init {
        server.on(HttpMethod.Put, "$base/watched") { r ->
            val body = r.body.orEmpty()
            val id = Regex("\"tmdbId\":(\\d+)").find(body)!!.groupValues[1]
            val keys = Regex("\\{\"season\":(\\d+),\"episode\":(\\d+)\\}").findAll(body).map { "$id:${it.groupValues[1]}:${it.groupValues[2]}" }.toList()
                .ifEmpty { listOf(id) }
            if ("\"watched\":true" in body) watched += keys else watched -= keys.toSet()
            Reply(204)
        }
        server.on(HttpMethod.Get, "$base/watched") {
            Reply(200, """{"items":[${watched.filter { ':' !in it }.joinToString(",") { """{"type":"movie","tmdbId":$it}""" }}]}""")
        }
        server.on(HttpMethod.Get, "$base/watched/(movie|series)/\\d+") { r ->
            val id = r.path.substringAfterLast('/')
            val eps = watched.filter { it.startsWith("$id:") }.joinToString(",") {
                val (_, s, e) = it.split(':')
                """{"season":$s,"episode":$e,"finished":true}"""
            }
            Reply(200, """{"movie":${id in watched},"episodes":[$eps]}""")
        }
        server.on(HttpMethod.Get, "$base/watchlater") { Reply(200, """{"items":[${later.joinToString(",") { """{"type":"movie","tmdbId":$it,"title":"T"}""" }}]}""") }
        server.on(HttpMethod.Put, "$base/watchlater/movie/\\d+") { r -> later += r.path.substringAfterLast('/'); Reply(204) }
        server.on(HttpMethod.Delete, "$base/watchlater/movie/\\d+") { r -> later -= r.path.substringAfterLast('/'); Reply(204) }
        server.on(HttpMethod.Get, "$base/hidden") { Reply(200, """{"items":[${hidden.joinToString(",") { """{"key":"movie:$it","title":"T"}""" }}]}""") }
        server.on(HttpMethod.Put, "$base/hidden") { r -> hidden += Regex("movie:(\\d+)").find(r.body.orEmpty())!!.groupValues[1]; Reply(204) }
        server.on(HttpMethod.Post, "$base/hidden/remove") { r -> hidden -= Regex("movie:(\\d+)").find(r.body.orEmpty())!!.groupValues[1]; Reply(204) }
        server.on(HttpMethod.Get, "$base/follows") { Reply(200, """{"items":[${follows.joinToString(",") { """{"type":"person","tmdbId":$it,"title":"P"}""" }}]}""") }
        server.on(HttpMethod.Put, "$base/follows/person/\\d+") { r -> follows += r.path.substringAfterLast('/'); Reply(204) }
        server.on(HttpMethod.Delete, "$base/follows/person/\\d+") { r -> follows -= r.path.substringAfterLast('/'); Reply(204) }
    }
}

private suspend fun realGraph() = testGraph(
    FakeServer().also { s ->
        Fixtures.account(s)
        UserState(s)
        s.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/mdblist/movie/tt0133093", """{"ratings":{"imdb":8.7,"metacritic":73}}""")
    },
).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

class DemoWatchedContractTest : WatchedRepositoryContract() {
    override suspend fun ready() = DemoWatchedRepository()
}

class RealWatchedContractTest : WatchedRepositoryContract() {
    override suspend fun ready() = realGraph().watched.also { assertTrue(it is RealWatchedRepository) }
}

class DemoFollowContractTest : FollowRepositoryContract() {
    override suspend fun ready() = DemoFollowRepository()
}

class RealFollowContractTest : FollowRepositoryContract() {
    override suspend fun ready() = realGraph().follows.also { assertTrue(it is RealFollowRepository) }
}

class DemoRatingsContractTest : RatingsSourceContract() {
    override suspend fun ready() = DemoRatingsSource()
    override val ratedId = "10378"
}

class RealRatingsContractTest : RatingsSourceContract() {
    override suspend fun ready() = realGraph().ratings.also { assertTrue(it is RealRatingsSource) }
    override val ratedId = "tt0133093"
}

class GraphLibraryPortsTest {
    @Test
    fun lesNouveauxDepotsSontStables() {
        val g = DemoGraph()
        assertSame(g.watched, g.watched)
        assertSame(g.follows, g.follows)
        assertSame(g.ratings, g.ratings)
    }
}
