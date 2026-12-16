package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CatalogRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}/lt"

    private suspend fun ready(server: FakeServer) = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    /** Liste TMDB de `n` titres distincts (identifiants à partir de `from`). */
    private fun page(from: Int, n: Int = 12, type: String? = null, date: String = "2020-01-01") = buildString {
        append("""{"page":1,"results":[""")
        append((from until from + n).joinToString(",") { id ->
            val mt = type?.let { "\"media_type\":\"$it\"," } ?: ""
            """{"id":$id,$mt"title":"Film $id","original_title":"Film $id","original_language":"fr","poster_path":"/p$id.jpg","backdrop_path":"/b$id.jpg","release_date":"$date","vote_count":5000,"genre_ids":[18],"vote_average":7.1}"""
        })
        append("]}")
    }

    @Test
    fun viderLeCacheRelanceLaRequete() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/movie/603", Fixtures.MOVIE_DETAIL)
        val graph = ready(server)
        graph.catalog.detail(MediaType.Movie, "603")
        graph.catalog.detail(MediaType.Movie, "603")
        assertEquals(1, server.count(HttpMethod.Get, "$cfg/tmdb/movie/603")) // réponse mémorisée
        graph.catalog.clearCache()
        graph.catalog.detail(MediaType.Movie, "603")
        assertEquals(2, server.count(HttpMethod.Get, "$cfg/tmdb/movie/603"))
    }

    @Test
    fun ficheFilm() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/movie/603", Fixtures.MOVIE_DETAIL)
        val graph = ready(server)
        val d = graph.catalog.detail(MediaType.Movie, "603")

        val req = server.last(HttpMethod.Get, "$cfg/tmdb/movie/603")
        assertEquals("BE", req.query["region"]) // région du profil
        assertEquals("fr-FR", req.query["language"])
        assertTrue(req.query["append_to_response"]!!.contains("release_dates"))
        assertEquals("fr,en,null,es,it,de,pt,nl,sv,da,no,pl", req.query["include_image_language"])

        assertEquals("Matrix", d.summary.title) // traduction fr-FR, pas « La Matrice » (fr-CA)
        assertEquals(1999, d.summary.year)
        assertEquals("https://image.tmdb.org/t/p/w500/p.jpg", d.summary.posterUrl)
        assertEquals("https://image.tmdb.org/t/p/w1280/b.jpg", d.summary.backdropUrl)
        assertEquals("https://image.tmdb.org/t/p/w500/logo-fr.png", d.summary.logoUrl) // PNG plutôt que SVG
        assertEquals("tt0133093", d.summary.imdbId)
        assertEquals("fr-trailer", d.trailerYoutubeKey)
        assertEquals(listOf("Action", "Science-Fiction"), d.genres)
        assertEquals(136, d.runtimeMin)
        assertEquals("Neo", d.cast.single().character)
        assertEquals("https://image.tmdb.org/t/p/w92/k.jpg", d.cast.single().photoUrl)
        assertEquals(listOf("Lana Wachowski", "Lilly Wachowski"), d.directors)
        assertEquals(listOf("604"), d.similar.map { it.id }) // ni sortie future, ni fiche sans affiche
        assertEquals("Sorti", d.status)
        assertTrue(d.inMyList) // 603 est dans la bibliothèque du profil
    }

    @Test
    fun episodesAvecProgression() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/series/1399/episodes", Fixtures.EPISODES_1399)
        server.json(HttpMethod.Get, "/user/profiles/p1/progress/series/1399", """{"items":[
            {"season":1,"episode":1,"positionSec":1240,"durationSec":3720,"finished":false},
            {"season":1,"episode":2,"positionSec":3300,"durationSec":3360,"finished":true}]}""")
        val graph = ready(server)
        val eps = graph.catalog.episodes("1399", 1)
        assertEquals(listOf(1, 2), eps.map { it.number })
        assertEquals("L'hiver vient", eps[0].title)
        assertEquals("tt0944947:1:1", eps[0].streamId)
        assertEquals(1240.0, eps[0].positionSec)
        assertEquals(1f / 3f, eps[0].progress!!, 0.01f)
        assertTrue(eps[1].watched)
        assertNull(eps[1].positionSec)
        assertEquals("fr-FR", server.last(HttpMethod.Get, "$cfg/series/1399/episodes").query["language"])
    }

    @Test
    fun episodesReplisTmdb() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/series/42/episodes", """{"error":"upstream_unavailable"}""", 503)
        server.json(HttpMethod.Get, "$cfg/tmdb/tv/42/season/1", """{"episodes":[{"episode_number":1,"name":"Pilote","still_path":"/s.jpg","runtime":40,"air_date":"2020-01-01"}]}""")
        val eps = ready(server).catalog.episodes("42", 1)
        assertEquals("Pilote", eps.single().title)
        assertEquals("https://image.tmdb.org/t/p/w500/s.jpg", eps.single().stillUrl)
    }

    @Test
    fun ficheSerieAvecSaisonsDuServeur() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/tv/1399", """{"id":1399,"name":"Le Trône de fer","original_name":"Game of Thrones","original_language":"en",
            "episode_run_time":[60],"created_by":[{"name":"David Benioff"}],"status":"Ended",
            "seasons":[{"season_number":1,"name":"Saison 1","episode_count":10}],
            "content_ratings":{"results":[{"iso_3166_1":"BE","rating":"16"}]}}""")
        server.json(HttpMethod.Get, "$cfg/series/1399/episodes", Fixtures.EPISODES_1399)
        val d = ready(server).catalog.detail(MediaType.Series, "1399")
        assertEquals(listOf(1, 2, 0), d.seasons.map { it.number }) // spéciaux en dernier
        assertEquals("-16", d.certification)
        assertEquals(listOf("David Benioff"), d.directors)
        assertEquals("Terminée", d.status)
        assertEquals(60, d.runtimeMin)
    }

    @OptIn(kotlin.concurrent.atomics.ExperimentalAtomicApi::class)
    @Test
    fun accueil() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "/user/profiles/p1/continue", Fixtures.CONTINUE)
        server.json(HttpMethod.Get, "$cfg/tmdb/tv/1399", Fixtures.TV_1399)
        val next = kotlin.concurrent.atomics.AtomicInt(1000)
        server.on(HttpMethod.Get, "$cfg/tmdb/discover/.*") { Reply(200, page(next.fetchAndAdd(100))) }
        server.on(HttpMethod.Get, "$cfg/tmdb/(trending/all/day|movie/now_playing|movie/upcoming)") { Reply(200, page(next.fetchAndAdd(100), type = "movie")) }
        server.json(HttpMethod.Get, "$cfg/top10/all", page(1, n = 8, type = "movie"))
        server.on(HttpMethod.Get, "$cfg/top10/(movie|tv)") { Reply(200, page(next.fetchAndAdd(100), n = 10)) }
        server.json(HttpMethod.Get, "$cfg/libres", """{"results":[],"total":0}""")
        server.on(HttpMethod.Get, "$cfg/tmdb/movie/[0-9]+") { r ->
            val id = r.path.substringAfterLast('/')
            Reply(200, """{"id":$id,"title":"Film $id","original_title":"Film $id","original_language":"fr","backdrop_path":"/b.jpg","images":{"logos":[{"file_path":"/l$id.png","iso_639_1":"fr"}]}}""")
        }
        val graph = ready(server)
        val rows = graph.catalog.home()

        val hero = rows.first()
        assertEquals(RowStyle.Hero, hero.style)
        assertEquals("À la une", hero.title)
        assertEquals(6, hero.items.size)
        assertEquals("https://image.tmdb.org/t/p/w500/l1.png", hero.items[0].logoUrl)
        assertEquals("window=day", "window=" + server.last(HttpMethod.Get, "$cfg/top10/all").query["window"])

        val cont = rows[1]
        assertEquals("continue", cont.id)
        assertEquals("Reprendre la lecture", cont.title)
        val got = cont.items.single()
        assertEquals("Le Trône de fer", got.title)
        assertEquals(MediaType.Series, got.type)
        assertEquals(0.2f, got.progress!!, 0.001f)
        assertEquals(2, got.resumeSeason)
        assertEquals(3, got.resumeEpisode)

        val ids = rows.map { it.id }
        assertTrue(ids.containsAll(listOf("films", "series", "top-series", "top-films", "cinema", "trending-day")), ids.toString())
        assertTrue("libres" !in ids) // rangée vide : pas affichée
        assertTrue("halloween" !in ids && "noel" in ids) // décembre
        assertEquals(RowStyle.Top10, rows.first { it.id == "top-films" }.style)
        assertEquals(10, rows.first { it.id == "top-films" }.items.size)
        assertEquals("Films populaires", rows.first { it.id == "films" }.title)
        val discover = server.requests.first { it.path == "$cfg/tmdb/discover/movie" }
        assertEquals("BE", discover.query["watch_region"])
        assertEquals("popularity.desc", discover.query["sort_by"])
    }

    @Test
    fun accueilEnPanneRemonteLErreur() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Get, "$cfg/.*") { Reply(503, """{"error":"tmdb_unavailable"}""") }
        val graph = ready(server)
        val err = assertFailsWith<ApiException> { graph.catalog.home() }
        assertEquals("tmdb_unavailable", err.code)
    }

    @Test
    fun recherche() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/search/multi", """{"results":[
            {"id":603,"media_type":"movie","title":"Matrix","release_date":"1999-03-31"},
            {"id":6384,"media_type":"person","name":"Keanu Reeves"},
            {"id":1399,"media_type":"tv","name":"Le Trône de fer","first_air_date":"2011-04-17"}]}""")
        val graph = ready(server)
        val found = graph.catalog.search("matrix")
        assertEquals(listOf(MediaType.Movie to "603", MediaType.Series to "1399"), found.map { it.type to it.id })
        assertEquals("matrix", server.last(HttpMethod.Get, "$cfg/tmdb/search/multi").query["query"])
        assertEquals(emptyList(), graph.catalog.search(" m "))
    }

    @Test
    fun pageFilms() = runTest {
        val server = FakeServer().also(Fixtures::account)
        var next = 1
        server.on(HttpMethod.Get, "$cfg/.*") { Reply(200, page(next).also { next += 100 }) }
        val rows = ready(server).catalog.movies()
        assertEquals("films", rows.first().id)
        assertTrue(rows.none { it.id == "series" })
    }
}
