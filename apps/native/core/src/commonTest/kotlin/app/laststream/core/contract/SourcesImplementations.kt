package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Reply
import app.laststream.core.SourcesFixtures
import app.laststream.core.demo.DemoDownloads
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CoroutineScope

// Implémentations soumises aux contrats de SourcesContracts.kt : démo et réelle (faux serveur).

class DemoSourceListContractTest : SourceListRepositoryContract() {
    override suspend fun ready() = DemoGraph(simulate = false).sourceList
    override val addonUrl = "https://nouvelle.extension/manifest.json"
}

class RealSourceListContractTest : SourceListRepositoryContract() {
    override suspend fun ready() = testGraph(FakeServer().also(SourcesFixtures::addons), SourcesFixtures.settingsWithPlex()).let { g ->
        g.auth.signIn("alice", "secret")
        g.auth.selectProfile("p1")
        g.sourceList.also { it.refresh() }
    }
    override val addonUrl = "stremio://nouvelle.extension"
}

private val film = TitleSummary("603", MediaType.Movie, "Matrix")

class DemoDownloadsContractTest : DownloadsRepositoryContract() {
    override fun fresh(scope: CoroutineScope) = DemoDownloads(emptyList())
    override val request = PlayRequest(film)
    override val source = SourcesFixtures.film
}

class RealDownloadsContractTest : DownloadsRepositoryContract() {
    override fun fresh(scope: CoroutineScope) = SourcesFixtures.downloads(
        FakeServer().also { s -> s.on(HttpMethod.Get, "/film.mkv") { Reply(200, "0123456789") } }, scope,
    )
    override val request = PlayRequest(film)
    override val source = SourcesFixtures.film
}
