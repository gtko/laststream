package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.CivilDate
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.EditorialRow
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonPage
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleRating
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedTitle
import app.laststream.core.model.WeekRelease
import app.laststream.core.model.YearPlay
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RealDiscoveryRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"

    private suspend fun ready(server: FakeServer, profileId: String = "p1") = testGraph(server).also {
        it.auth.signIn("alice", "secret").getOrThrow()
        if (profileId == "p2") it.auth.openProfile("p2", "1234").getOrThrow() else it.auth.selectProfile("p1")
    }

    @Test
    fun personAppelleAppendEtRepliBiographieAnglaise() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Get, "$cfg/lt/tmdb/person/7") { req ->
            if (req.query["language"] == "en-US") {
                Reply(200, """{"id":7,"name":"Ada","biography":"English biography fallback."}""")
            } else {
                Reply(
                    200,
                    """{
                      "id":7,"name":"Ada","biography":"","profile_path":"/p.jpg",
                      "external_ids":{"imdb_id":"nm7","instagram_id":"ada","twitter_id":"ada_x"},
                      "images":{"profiles":[{"file_path":"/ph1.jpg"}]},
                      "combined_credits":{"cast":[{"id":1,"media_type":"movie","title":"Film","release_date":"2020-01-01","poster_path":"/p1.jpg","backdrop_path":"/b1.jpg","popularity":12.0,"genre_ids":[18]}],"crew":[]}
                    }""",
                )
            }
        }
        val page = ready(server).discovery.person("7")
        val firstReq = server.requests.first { it.path == "$cfg/lt/tmdb/person/7" }
        assertEquals("combined_credits,images,external_ids", firstReq.query["append_to_response"])
        assertEquals("English biography fallback.", page.biography)
        assertEquals("https://image.tmdb.org/t/p/w1280/b1.jpg", page.backdropUrl)
        assertEquals(listOf("https://image.tmdb.org/t/p/w500/ph1.jpg"), page.photos)
        assertEquals("nm7", page.externalIds.imdbId)
        assertEquals(1, page.filmography.size)
        assertEquals(2, server.count(HttpMethod.Get, "$cfg/lt/tmdb/person/7"))
    }

    @Test
    fun noteEnvoyeeRetireeEtRefusee() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Put, "/user/profiles/p1/ratings/series/1399") { Reply(204) }
        server.on(HttpMethod.Delete, "/user/profiles/p1/ratings/series/1399") { Reply(204) }
        val repo = ready(server).discovery
        val got = TitleSummary("1399", MediaType.Series, "Le Trône de fer")
        assertTrue(repo.setRating(got, 4.5).isSuccess)
        assertEquals("""{"rating":4.5,"title":"Le Trône de fer"}""", server.last(HttpMethod.Put, "/user/profiles/p1/ratings/series/1399").body)
        assertTrue(repo.setRating(got, null).isSuccess)
        assertEquals(1, server.count(HttpMethod.Delete, "/user/profiles/p1/ratings/series/1399"))
        assertTrue(repo.setRating(TitleSummary("603", MediaType.Movie, ""), 3.0).isFailure)
    }

    @Test
    fun personSansRepliQuandBioPresenteEtFiltreEnfant() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Post, "/user/profiles/p2/unlock", """{"token":"pin-tok","expiresAt":"2026-12-15T12:00:00.000Z"}""")
        server.json(
            HttpMethod.Get,
            "$cfg/lt/tmdb/person/8",
            """{
              "id":8,"name":"Bob","biography":"Déjà en français.",
              "combined_credits":{"cast":[
                {"id":1,"media_type":"movie","title":"Adulte","release_date":"2020-01-01","genre_ids":[27]},
                {"id":2,"media_type":"movie","title":"Dessin","release_date":"2021-01-01","poster_path":"/k.jpg","genre_ids":[16]}
              ],"crew":[]}
            }""",
        )
        val p = ready(server, "p2").discovery.person("8")
        assertEquals(1, server.count(HttpMethod.Get, "$cfg/lt/tmdb/person/8"))
        assertEquals("Déjà en français.", p.biography)
        assertEquals(listOf("2"), p.filmography.map { it.title.id })
    }

    @Test
    fun personWhySuccesErreurEtInvalide() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Post, "$cfg/lt/person-why", """{"text":"Actrice française reconnue."}""")
        val repo = ready(server).discovery
        assertEquals("Actrice française reconnue.", repo.personWhy("438631", "fr-FR"))
        val req = server.last(HttpMethod.Post, "$cfg/lt/person-why")
        val body = Json.parseToJsonElement(req.body!!).jsonObject
        assertEquals("438631", body["tmdbId"]!!.jsonPrimitive.content)
        assertEquals("fr-FR", body["language"]!!.jsonPrimitive.content)

        assertNull(repo.personWhy("not-a-number", "fr-FR"))

        server.json(HttpMethod.Post, "$cfg/lt/person-why", """{"error":"service_not_configured"}""", 404)
        assertNull(repo.personWhy("438631", ""))
    }

    @Test
    fun demoEtContratParDefaut() = runTest {
        val demo = DemoGraph()
        val detail = demo.catalog.detail(MediaType.Movie, "45745")
        assertEquals("Sintel", detail.originalTitle)
        assertEquals("demo-blender", detail.collectionId)
        assertTrue(detail.collection.size >= 2)
        assertNotNull(detail.providers)

        val person = demo.discovery.person("42")
        assertTrue(person.filmography.isNotEmpty())
        assertTrue(person.photos.isNotEmpty())
        assertNotNull(person.backdropUrl)
        assertNotNull(person.externalIds.imdbId)
        assertTrue(demo.discovery.personWhy("42", "fr-FR")!!.contains("Sintel"))
        assertTrue(demo.discovery.personWhy("42", "en-US")!!.contains("Sintel"))

        val minimal = object : DiscoveryRepository {
            override suspend fun discover(query: DiscoverQuery, page: Int) = emptyList<TitleSummary>()
            override suspend fun folderTitles(folder: CollectionFolder, page: Int) = emptyList<TitleSummary>()
            override suspend fun services() = emptyList<StreamingService>()
            override suspend fun serviceRows(slug: String, media: MediaType) = emptyList<HomeRow>()
            override suspend fun person(id: String) = PersonPage(id, "X")
            override suspend fun watchedTitles() = emptyList<WatchedTitle>()
            override suspend fun titleMeta(type: MediaType, id: String): TitleMeta? = null
            override suspend fun yearPlays(year: Int) = emptyList<YearPlay>()
            override suspend fun ratings() = emptyList<TitleRating>()
            override suspend fun setRating(title: TitleSummary, stars: Double?) = Result.success(Unit)
            override suspend fun calendar(from: app.laststream.core.model.CivilDate, to: CivilDate) = emptyList<app.laststream.core.model.CalEvent>()
            override suspend fun editorial() = emptyList<EditorialRow>()
            override suspend fun weekReleases(today: CivilDate) = emptyList<WeekRelease>()
        }
        assertNull(minimal.personWhy("1", "fr-FR"))
    }
}
