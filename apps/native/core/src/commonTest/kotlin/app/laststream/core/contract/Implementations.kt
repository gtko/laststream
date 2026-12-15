package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod

// Implémentations soumises aux contrats de RepositoryContracts.kt : démo (DemoGraph) et réelle (API sur faux serveur).

private const val CFG = "/${Fixtures.CONFIG}"

/** Graphe réel connecté au profil p1, sur un faux serveur qui sert la fiche de Matrix, les épisodes et les sources. */
private suspend fun realReady() = testGraph(
    FakeServer().also { s ->
        Fixtures.account(s)
        s.json(HttpMethod.Get, "$CFG/lt/tmdb/movie/603", Fixtures.MOVIE_DETAIL)
        s.json(HttpMethod.Get, "$CFG/lt/series/1399/episodes", Fixtures.EPISODES_1399)
        s.json(HttpMethod.Get, "/user/profiles/p1/progress/series/1399", """{"items":[]}""")
        s.json(HttpMethod.Get, "$CFG/lt/tmdb/movie/603/external_ids", """{"id":603,"imdb_id":"tt0133093"}""")
        s.json(HttpMethod.Get, "$CFG/stream/movie/tt0133093.json", Fixtures.STREAMS)
        s.json(HttpMethod.Get, "/cfg/stream/movie/tt0133093.json", Fixtures.ADDON_STREAMS)
        s.on(HttpMethod.Put, "/user/profiles/p1/library/.*") { Reply(204) }
        s.on(HttpMethod.Delete, "/user/profiles/p1/library/.*") { Reply(204) }
    },
).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

private val got = TitleSummary("1399", MediaType.Series, "Le Trône de fer", posterUrl = "https://image.tmdb.org/t/p/w342/got.jpg")

class DemoAuthContractTest : AuthRepositoryContract() {
    override suspend fun fresh() = DemoGraph().auth
    override val email = "demo"
    override val password = "demo"
    override val profileId = "p1"
}

class RealAuthContractTest : AuthRepositoryContract() {
    override suspend fun fresh() = testGraph(FakeServer().also(Fixtures::account)).auth
    override val email = "alice"
    override val password = "secret"
    override val profileId = "p1"
}

class DemoCatalogContractTest : CatalogRepositoryContract() {
    override suspend fun ready() = DemoGraph().catalog
    override val movieId = "10378"
    override val seriesId = "demo-s1"
    override val season = 1
}

class RealCatalogContractTest : CatalogRepositoryContract() {
    override suspend fun ready() = realReady().catalog
    override val movieId = "603"
    override val seriesId = "1399"
    override val season = 1
}

class DemoLibraryContractTest : LibraryRepositoryContract() {
    override suspend fun ready() = DemoGraph().library
    override val title = TitleSummary("demo-s1", MediaType.Series, "Spring Tales")
}

class RealLibraryContractTest : LibraryRepositoryContract() {
    override suspend fun ready() = realReady().library
    override val title = got
}

class DemoSourceContractTest : SourceRepositoryContract() {
    override suspend fun ready() = DemoGraph().sources
    override val request = PlayRequest(TitleSummary("10378", MediaType.Movie, "Big Buck Bunny"))
}

class RealSourceContractTest : SourceRepositoryContract() {
    override suspend fun ready() = realReady().sources
    override val request = PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix"))
}

class DemoSettingsContractTest : SettingsContract() {
    override fun fresh() = DemoGraph().settings
}

class InMemorySettingsContractTest : SettingsContract() {
    override fun fresh() = InMemorySettings()
}

class DemoGraphContractTest : AppGraphContract() {
    override fun graph() = DemoGraph()
}

class RealGraphContractTest : AppGraphContract() {
    override fun graph() = testGraph(FakeServer().also(Fixtures::account))
}
