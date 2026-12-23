package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MigrationCategory
import app.laststream.core.repo.MigrationRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Contrat de [MigrationRepository] : seules les catégories choisies sont écrites, et le bilan rend compte de tout. */
abstract class MigrationRepositoryContract {
    /** Dépôt prêt, dont le compte Stremio contient au moins un film vu. */
    abstract suspend fun ready(): MigrationRepository

    @Test
    fun rienDeChoisiRienDEcrit() = runTest {
        val repo = ready()
        val report = repo.write(repo.readStremio("a@b.fr", "secret"), emptySet())
        assertEquals(0, report.total)
        assertTrue(report.failed.isEmpty())
    }

    @Test
    fun leBilanCompteChaqueElement() = runTest {
        val repo = ready()
        val bundle = repo.readStremio("a@b.fr", "secret")
        val steps = mutableListOf<Pair<Int, Int>>()
        val report = repo.write(bundle, MigrationCategory.entries.toSet()) { done, total -> steps += done to total }
        assertTrue((report.imported[MigrationCategory.Watched] ?: 0) > 0)
        assertEquals(0, report.remaining)
        assertEquals(bundle.usable(MigrationCategory.entries.toSet()).size, report.total + report.failed.size)
        assertEquals(steps.indices.map { it + 1 to steps.size }, steps)
    }
}

class DemoMigrationContractTest : MigrationRepositoryContract() {
    override suspend fun ready() = DemoGraph(simulate = false).migration
}

class RealMigrationContractTest : MigrationRepositoryContract() {
    override suspend fun ready(): MigrationRepository {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Post, "/api/login", """{"result":{"authKey":"cle"}}""")
        server.json(HttpMethod.Post, "/api/datastoreGet", """{"result":[{"_id":"tmdb:603","name":"Matrix","type":"movie","state":{"timesWatched":1}}]}""")
        server.json(HttpMethod.Get, "/${Fixtures.CONFIG}/lt/tmdb/movie/603", Fixtures.MOVIE_DETAIL)
        server.on(HttpMethod.Put, "/user/profiles/p1/.*") { Reply(204) }
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        return graph.migration
    }
}
