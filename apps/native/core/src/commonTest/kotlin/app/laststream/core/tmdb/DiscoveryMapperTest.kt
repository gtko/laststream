package app.laststream.core.tmdb

import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonExternalIds
import app.laststream.core.model.PersonRole
import app.laststream.core.model.TitleSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DiscoveryMapperTest {
    private val ctx = LocaleContext()
    private val today = "2026-12-15"
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    private fun richPersonJson(): JsonObject = obj(
        """{
          "id":7,"name":"Ada Martin","gender":1,"known_for_department":"Acting","birthday":"1980-05-02","deathday":"2025-01-10",
          "place_of_birth":"Lyon","profile_path":"/p.jpg","biography":"",
          "external_ids":{"imdb_id":"nm1","instagram_id":"ada","twitter_id":"ada_x"},
          "images":{"profiles":[{"file_path":"/ph1.jpg"},{"file_path":"/ph2.jpg"},{"file_path":"/ph1.jpg"},{"file_path":""}]},
          "combined_credits":{
            "cast":[
              {"id":1,"media_type":"movie","title":"Premier film","release_date":"2005-03-01","character":"Lise","popularity":10.0,"vote_count":900,"vote_average":7.5,"backdrop_path":"/b1.jpg","poster_path":"/m1.jpg","genre_ids":[18]},
              {"id":2,"media_type":"tv","name":"Série culte","first_air_date":"2012-09-01","character":"Mona","popularity":40.0,"vote_count":500,"vote_average":8.1,"poster_path":"/t2.jpg","genre_ids":[16]},
              {"id":3,"media_type":"tv","name":"Talk-show","first_air_date":"2015-01-01","character":"Herself","popularity":99.0,"backdrop_path":"/talk.jpg","poster_path":"/talkp.jpg","genre_ids":[10767]},
              {"id":4,"media_type":"movie","title":"Bientôt","release_date":"2099-01-01","character":"Eve","popularity":5.0,"vote_count":0,"genre_ids":[18]},
              {"id":10,"media_type":"movie","title":"Archive doc","release_date":"2016-01-01","character":"Archive footage","popularity":80.0,"backdrop_path":"/arc.jpg","poster_path":"/arc_p.jpg","genre_ids":[99]},
              {"id":11,"media_type":"tv","name":"Journal","first_air_date":"2017-01-01","character":"Invitée","popularity":70.0,"poster_path":"/news.jpg","genre_ids":[10763]},
              {"id":9,"media_type":"person","name":"Ignoré"}
            ],
            "crew":[
              {"id":5,"media_type":"movie","title":"Son film","release_date":"2020-06-01","job":"Director","department":"Directing","popularity":15.0,"vote_count":150,"vote_average":6.9,"poster_path":"/c5.jpg","backdrop_path":"/b5.jpg","genre_ids":[18]},
              {"id":5,"media_type":"movie","title":"Son film","release_date":"2020-06-01","job":"Screenplay","department":"Writing","popularity":15.0,"vote_count":150,"vote_average":6.9,"poster_path":"/c5.jpg","genre_ids":[18]},
              {"id":6,"media_type":"movie","title":"Produit","release_date":"2018-01-01","job":"Executive Producer","department":"Production","popularity":8.0,"vote_count":80,"vote_average":6.0,"genre_ids":[10751]},
              {"id":8,"media_type":"movie","title":"Technique","release_date":"2010-01-01","job":"Gaffer","department":"Lighting","popularity":4.0,"vote_count":20,"genre_ids":[18]},
              {"id":1,"media_type":"movie","title":"Premier film","release_date":"2005-03-01","job":"Writer","department":"Writing","genre_ids":[18]}
            ]
          }
        }""",
    )

    @Test
    fun personCompletPariteWeb() {
        val p = DiscoveryMapper.person(richPersonJson(), ctx, today, kidOnly = false, fallbackBiography = "Bio EN")
        assertEquals("7", p.id)
        assertEquals("Ada Martin", p.name)
        assertEquals("https://image.tmdb.org/t/p/w500/p.jpg", p.photoUrl)
        assertEquals("Bio EN", p.biography)
        assertEquals("1980-05-02", p.birthday)
        assertEquals("2025-01-10", p.deathday)
        assertEquals("Lyon", p.birthPlace)
        assertEquals("Acting", p.department)
        assertEquals(1, p.gender)

        assertEquals(PersonExternalIds("nm1", "ada", "ada_x"), p.externalIds)
        assertEquals(listOf("https://image.tmdb.org/t/p/w500/ph1.jpg", "https://image.tmdb.org/t/p/w500/ph2.jpg"), p.photos)
        // Série culte a pop=40 mais pas de backdrop_path -> le crédit le plus populaire avec backdrop_path est Son film (pop=15)
        assertEquals("https://image.tmdb.org/t/p/w1280/b5.jpg", p.backdropUrl)

        // Talk-show (10767), Journal (10763), Archive doc (self), person (9) exclus
        val ids = p.filmography.map { it.title.id }
        assertEquals(listOf("4", "5", "6", "2", "8", "1"), ids)
        val merged = p.filmography.first { it.title.id == "1" }
        assertEquals(listOf("Acteur", "Scénario"), merged.roles)
        assertEquals("Lise", merged.character)
        val dir = p.filmography.first { it.title.id == "5" }
        assertEquals(listOf("Réalisateur", "Scénario"), dir.roles)
        assertEquals(listOf("Production"), p.filmography.first { it.title.id == "6" }.roles)
        assertEquals(listOf("Équipe"), p.filmography.first { it.title.id == "8" }.roles)

        // Stats (titres sortis hors futur) : movies 1,5,6,8 = 4 ; series 2 = 1
        assertEquals(4, p.movies)
        assertEquals(1, p.series)
        assertEquals(2005, p.firstYear)
        assertEquals(2020, p.lastYear)
        assertEquals((7.5 + 8.1 + 6.9 + 6.0) / 4.0, p.averageRating!!, 0.001)

        // Rangées (avec poster et sortis)
        assertEquals(listOf("2", "5", "1"), p.popular.map { it.id })
        assertEquals(listOf("5", "2", "1"), p.recent.map { it.id })
        assertEquals(listOf("2", "1", "5"), p.best.map { it.id })
        assertEquals(listOf("5"), p.directed.map { it.id })
    }

    @Test
    fun personProfilEnfantEtCasVides() {
        val kid = DiscoveryMapper.person(richPersonJson(), ctx, today, kidOnly = true)
        assertEquals(listOf("6", "2"), kid.filmography.map { it.title.id })
        assertEquals(listOf("2"), kid.popular.map { it.id })

        val empty = DiscoveryMapper.person(obj("""{"id":99,"name":"Vide","biography":"Bio FR"}"""), ctx, today)
        assertEquals("Bio FR", empty.biography)
        assertEquals(emptyList(), empty.filmography)
        assertNull(empty.backdropUrl)
        assertNull(empty.averageRating)
        assertNull(empty.firstYear)
    }

    @Test
    fun autresMappersDeDecouverte() {
        val pdMovie = DiscoveryMapper.pickDetail(obj("""{"runtime":110,"genres":[{"name":"Action"},{"name":"Drame"},{"name":"Autre"}]}"""), MediaType.Movie)
        assertEquals(110, pdMovie.minutes)
        assertEquals(listOf("Action", "Drame"), pdMovie.genres)

        val pdTv = DiscoveryMapper.pickDetail(obj("""{"episode_run_time":[48]}"""), MediaType.Series)
        assertEquals(48, pdTv.minutes)

        val metaRaw = obj(
            """{"id":603,"title":"Matrix","release_date":"1999-03-31","runtime":136,"poster_path":"/m.jpg",
              "genres":[{"id":28,"name":"Action"}],
              "credits":{"cast":[{"id":1,"name":"Keanu"}],"crew":[{"id":2,"name":"Lana","job":"Director"}]}}""",
        )
        val meta = DiscoveryMapper.meta(metaRaw, MediaType.Movie, ctx, "Sans titre")
        assertEquals("movie:603", meta.key)
        assertEquals(1999, meta.year)
        assertEquals(136, meta.runtime)
        assertEquals(listOf(PersonRole.Director, PersonRole.Cast), meta.people.map { it.role })

        val tvMeta = DiscoveryMapper.meta(
            obj("""{"id":10,"name":"Série","first_air_date":"2020-01-01","episode_run_time":[50],"number_of_episodes":8,"created_by":[{"id":3,"name":"Créateur"},{"id":3,"name":"Créateur"}]}"""),
            MediaType.Series,
            ctx,
            "Sans titre",
        )
        assertEquals("tv:10", tvMeta.key)
        assertEquals(50, tvMeta.episodeRuntime)
        assertEquals(8, tvMeta.episodes)
        assertEquals(1, tvMeta.people.size)

        val pEvents = DiscoveryMapper.personEvents(
            obj("""{"cast":[{"id":1,"media_type":"movie","title":"F","release_date":"2026-12-10","poster_path":"/p.jpg"},{"id":2,"media_type":"movie","title":"Hors","release_date":"2025-01-01","poster_path":"/p.jpg"}],"crew":[]}"""),
            "Ada",
            "2026-12-01",
            "2026-12-31",
            ctx,
        )
        assertEquals(listOf("1"), pEvents.map { it.title.id })

        val show = TitleSummary("10", MediaType.Series, "Série")
        val sEvents = DiscoveryMapper.seasonEvents(
            obj("""{"season_number":2,"episodes":[{"episode_number":1,"name":"E1","air_date":"2026-12-15"},{"episode_number":2,"air_date":"2026-11-01"}]}"""),
            show,
            "2026-12-01",
            "2026-12-31",
        )
        assertEquals(listOf(1), sEvents.map { it.episode })

        val mEvents = DiscoveryMapper.movieEvents(
            obj("""{"release_dates":{"results":[{"iso_3166_1":"FR","release_dates":[{"type":3,"release_date":"2026-12-18"}]}]}}"""),
            TitleSummary("1", MediaType.Movie, "Film"),
            "FR",
            "2026-12-01",
            "2026-12-31",
        )
        assertEquals(listOf("2026-12-18"), mEvents.map { it.date })
    }
}
