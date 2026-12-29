package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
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
        assertTrue(req.query["append_to_response"]!!.contains("watch/providers"))
        assertEquals("fr,en,null,es,it,de,pt,nl,sv,da,no,pl", req.query["include_image_language"])

        assertEquals("Matrix", d.summary.title) // traduction fr-FR, pas « La Matrice » (fr-CA)
        assertEquals("The Matrix", d.originalTitle)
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
    fun episodesHorsHistoireDUnAnime() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/series/1399/episodes", Fixtures.EPISODES_1399)
        server.json(HttpMethod.Get, "$cfg/series/1399/fillers", """{"fillers":[{"season":1,"episode":2,"kind":"filler"},{"season":1,"episode":1,"kind":"autre"},{"episode":1,"kind":"recap"}]}""")
        // Vraie horloge : avec le temps virtuel de runTest, le délai d'attente des « fillers » peut expirer avant la réponse.
        val episodes = withContext(Dispatchers.Default) { ready(server).catalog.episodes("1399", 1) }
        assertEquals(listOf(null, "filler"), episodes.map { it.filler })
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
        assertEquals("Game of Thrones", d.originalTitle)
        assertEquals(60, d.runtimeMin)
    }

    @Test
    fun ficheFilmAvecCollectionEtFournisseurs() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/movie/438631",
            """{
              "id":438631,"title":"Dune","original_title":"Dune","original_language":"en","release_date":"2021-09-15",
              "poster_path":"/d1.jpg","backdrop_path":"/db1.jpg",
              "belongs_to_collection":{"id":726871,"name":"Dune (Saga)"},
              "watch/providers":{"results":{"BE":{
                "link":"https://www.themoviedb.org/movie/438631/watch?locale=BE",
                "flatrate":[{"provider_name":"Prime Video","logo_path":"/pv.jpg","display_priority":2},{"provider_name":"Netflix","logo_path":"/nf.jpg","display_priority":1},{"provider_name":"SansLogo"}],
                "free":[{"provider_name":"Arte","logo_path":"/arte.jpg","display_priority":3}],
                "ads":[{"provider_name":"Arte","logo_path":"/arte.jpg","display_priority":1},{"provider_name":"Pluto","logo_path":"/pluto.jpg","display_priority":2}],
                "rent":[{"provider_name":"Apple TV","logo_path":"/apple.jpg","display_priority":1},{"provider_name":"Netflix","logo_path":"/nf.jpg","display_priority":2}],
                "buy":[{"provider_name":"Canal VOD","logo_path":"/canal.jpg","display_priority":1}]
              }}}
            }""",
        )
        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/collection/726871",
            """{
              "id":726871,"name":"Dune - Saga",
              "parts":[
                {"id":693134,"title":"Dune : Deuxième partie","poster_path":"/d2.jpg","release_date":"2024-02-28"},
                {"id":438631,"title":"Dune","poster_path":"/d1.jpg","release_date":"2021-09-15"},
                {"id":999999,"title":"Dune : Messiah","poster_path":"/d3.jpg","release_date":"2099-12-01"},
                {"id":888888,"title":"Sans affiche","poster_path":null,"release_date":"2020-01-01"}
              ]
            }""",
        )
        val d = ready(server).catalog.detail(MediaType.Movie, "438631")
        assertEquals("726871", d.collectionId)
        assertEquals("Dune - Saga", d.collectionName)
        assertEquals(listOf("438631", "693134"), d.collection.map { it.id })
        val pr = d.providers!!
        assertEquals("https://www.themoviedb.org/movie/438631/watch?locale=BE", pr.link)
        assertEquals(listOf("Netflix", "Prime Video"), pr.flatrate.map { it.name })
        assertEquals("https://image.tmdb.org/t/p/w92/nf.jpg", pr.flatrate.first().logoUrl)
        assertEquals(listOf("Arte", "Pluto"), pr.free.map { it.name })
        assertEquals(listOf("Apple TV"), pr.rent.map { it.name }) // Netflix dédoublonné
        assertEquals(listOf("Canal VOD"), pr.buy.map { it.name })
    }

    @Test
    fun ficheFilmCollectionTropCourteOuEnPanne() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/movie/10",
            """{"id":10,"title":"Solo","poster_path":"/s.jpg","release_date":"2020-01-01","belongs_to_collection":{"id":100,"name":"Saga"}}""",
        )
        server.json(HttpMethod.Get, "$cfg/tmdb/collection/100", """{"id":100,"name":"Saga","parts":[{"id":10,"title":"Solo","poster_path":"/s.jpg","release_date":"2020-01-01"}]}""")
        val single = ready(server).catalog.detail(MediaType.Movie, "10")
        assertEquals(emptyList(), single.collection)

        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/movie/11",
            """{"id":11,"title":"Err","poster_path":"/e.jpg","release_date":"2020-01-01","belongs_to_collection":{"id":101,"name":"Saga Err"}}""",
        )
        server.json(HttpMethod.Get, "$cfg/tmdb/collection/101", """{"error":"upstream"}""", 503)
        val broken = ready(server).catalog.detail(MediaType.Movie, "11")
        assertEquals(emptyList(), broken.collection)
        assertEquals("101", broken.collectionId)
    }

    @OptIn(kotlin.concurrent.atomics.ExperimentalAtomicApi::class)
    @Test
    fun accueil() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "/user/profiles/p1/continue", Fixtures.CONTINUE)
        server.json(HttpMethod.Get, "$cfg/tmdb/tv/1399", Fixtures.TV_1399)
        val next = kotlin.concurrent.atomics.AtomicInt(1000)
        server.on(HttpMethod.Get, "$cfg/tmdb/discover/.*") { Reply(200, page(next.fetchAndAdd(100))) }
        server.on(HttpMethod.Get, "$cfg/tmdb/(trending/all/day|movie/upcoming)") { Reply(200, page(next.fetchAndAdd(100), type = "movie")) }
        server.json(HttpMethod.Get, "$cfg/tmdb/movie/now_playing", page(9000, n = 12, type = "movie", date = "2026-12-01"))
        server.json(HttpMethod.Get, "$cfg/tmdb/trending/movie/week", page(1, n = 6, type = "movie"))
        server.json(HttpMethod.Get, "$cfg/tmdb/trending/tv/week", page(51, n = 6, type = "tv"))
        server.on(HttpMethod.Get, "$cfg/top10/(movie|tv)") { Reply(200, page(next.fetchAndAdd(100), n = 10)) }
        server.json(HttpMethod.Get, "$cfg/libres", """{"results":[],"total":0}""")
        server.on(HttpMethod.Get, "$cfg/tmdb/movie/[0-9]+") { r ->
            val id = r.path.substringAfterLast('/')
            val cinema = (id.toIntOrNull() ?: 0) >= 9000
            val extra = if (cinema) {
                ""","release_date":"2026-12-01","release_dates":{"results":[{"iso_3166_1":"BE","release_dates":[{"type":3,"release_date":"2026-12-01T00:00:00.000Z"}]}]}"""
            } else {
                ""","release_date":"2020-01-01""""
            }
            Reply(200, """{"id":$id,"title":"Film $id","original_title":"Film $id","original_language":"fr","backdrop_path":"/b.jpg","images":{"logos":[{"file_path":"/l$id.png","iso_639_1":"fr"}]}$extra}""")
        }
        server.on(HttpMethod.Get, "$cfg/tmdb/tv/[0-9]+") { r ->
            val id = r.path.substringAfterLast('/')
            if (id == "1399") Reply(200, Fixtures.TV_1399)
            else Reply(200, """{"id":$id,"name":"Série $id","original_name":"Série $id","original_language":"fr","backdrop_path":"/b.jpg","images":{"logos":[{"file_path":"/l$id.png","iso_639_1":"fr"}]}}""")
        }
        val graph = ready(server)
        val rows = graph.catalog.home()

        val hero = rows.first()
        assertEquals(RowStyle.Hero, hero.style)
        assertEquals("À la une", hero.title)
        assertEquals(8, hero.items.size)
        assertEquals(MediaType.Movie, hero.items[0].type)
        assertEquals(MediaType.Series, hero.items[1].type)
        assertEquals("https://image.tmdb.org/t/p/w500/l1.png", hero.items[0].logoUrl)
        assertEquals("https://image.tmdb.org/t/p/w500/l51.png", hero.items[1].logoUrl)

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
        // Les rangées partent en parallèle : l'ordre d'arrivée des requêtes varie.
        val discover = server.requests.filter { it.path == "$cfg/tmdb/discover/movie" }
        assertTrue(discover.any { it.query["watch_region"] == "BE" && it.query["sort_by"] == "popularity.desc" }, discover.map { it.query }.toString())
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

    @Test
    fun tendancesExclutNonSortisEtUniquementAuCinema() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/trending/all/week",
            """{"results":[
                {"id":1,"media_type":"movie","title":"Film Dispo","release_date":"2020-05-01","vote_count":1500,"genre_ids":[18],"poster_path":"/p1.jpg"},
                {"id":2,"media_type":"movie","title":"Film Futur","release_date":"2027-06-01","vote_count":1500,"genre_ids":[28],"poster_path":"/p2.jpg"},
                {"id":3,"media_type":"movie","title":"Film En Salle","release_date":"2026-12-01","vote_count":1500,"genre_ids":[28],"poster_path":"/p3.jpg"},
                {"id":4,"media_type":"tv","name":"Série Dispo","first_air_date":"2024-01-10","vote_count":500,"genre_ids":[18],"poster_path":"/p4.jpg"}
            ]}""",
        )
        server.json(
            HttpMethod.Get,
            "$cfg/tmdb/movie/3",
            """{"id":3,"title":"Film En Salle","release_date":"2026-12-01","release_dates":{"results":[{"iso_3166_1":"BE","release_dates":[{"type":3,"release_date":"2026-12-01T00:00:00.000Z"}]}]}}""",
        )
        val items = ready(server).catalog.trending()
        assertEquals(listOf("1", "4"), items.map { it.id })
    }
}
