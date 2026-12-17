package app.laststream.core.tmdb

import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TmdbMapperDetailTest {
    private val fr = LocaleContext()
    private val ui = Strings.fr
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    @Test
    fun detailFilmEtSerieAvecProvidersEtCollection() {
        val raw = obj(
            """{
              "id":438631,"title":"Dune","original_title":"Dune: Part One","original_language":"en","release_date":"2021-09-15",
              "poster_path":"/d.jpg","backdrop_path":"/b.jpg","runtime":155,"status":"Released",
              "belongs_to_collection":{"id":726871,"name":"Dune (Saga)"},
              "watch/providers":{"results":{"FR":{
                "link":"https://jw/dune",
                "flatrate":[
                  {"provider_name":"P7","logo_path":"/p7.png","display_priority":7},
                  {"provider_name":"P1","logo_path":"/p1.png","display_priority":1},
                  {"provider_name":"P2","logo_path":"/p2.png","display_priority":2},
                  {"provider_name":"P3","logo_path":"/p3.png","display_priority":3},
                  {"provider_name":"P4","logo_path":"/p4.png","display_priority":4},
                  {"provider_name":"P5","logo_path":"/p5.png","display_priority":5},
                  {"provider_name":"P6","logo_path":"/p6.png","display_priority":6},
                  {"provider_name":"NoLogo"}
                ],
                "free":[{"provider_name":"France.tv","logo_path":"/ftv.png","display_priority":2}],
                "ads":[{"provider_name":"France.tv","logo_path":"/ftv.png","display_priority":1},{"provider_name":"TF1+","logo_path":"/tf1.png","display_priority":3}],
                "rent":[{"provider_name":"P7","logo_path":"/p7.png","display_priority":1},{"provider_name":"P1","logo_path":"/p1.png","display_priority":2}],
                "buy":[{"provider_name":"Apple TV","logo_path":"/atv.png","display_priority":1},{"provider_name":"P7","logo_path":"/p7.png","display_priority":2}]
              }}},
              "similar":{"results":[{"id":2,"title":"Similaire","poster_path":"/s.jpg","release_date":"2020-01-01"}]}
            }""",
        )
        val d = TmdbMapper.detail(raw, MediaType.Movie, fr, ui, "2026-12-15")
        assertEquals("Dune: Part One", d.originalTitle)
        assertEquals("726871", d.collectionId)
        assertEquals("Dune (Saga)", d.collectionName)
        assertEquals(emptyList(), d.collection)
        assertEquals(listOf("2"), d.similar.map { it.id })
        val p = d.providers!!
        assertEquals("https://jw/dune", p.link)
        assertEquals(listOf("P1", "P2", "P3", "P4", "P5", "P6"), p.flatrate.map { it.name })
        assertEquals("https://image.tmdb.org/t/p/w92/p1.png", p.flatrate.first().logoUrl)
        assertEquals(listOf("France.tv", "TF1+"), p.free.map { it.name })
        assertEquals(listOf("P7"), p.rent.map { it.name }) // P7 non retenu dans flatrate reste dispo, P1 dédoublonné
        assertEquals(listOf("Apple TV"), p.buy.map { it.name }) // P7 déjà pris dans rent
    }

    @Test
    fun watchProvidersLimitesEtAbsence() {
        assertNull(TmdbMapper.watchProviders(obj("{}"), "FR"))
        assertNull(TmdbMapper.watchProviders(obj("""{"watch/providers":{"results":{"US":{}}}}"""), "FR"))
        val raw = obj(
            """{"watch/providers":{"results":{"FR":{
              "free":[
                {"provider_name":"A","logo_path":"/a.png"},
                {"provider_name":"B","logo_path":"/b.png"},
                {"provider_name":"C","logo_path":"/c.png"},
                {"provider_name":"D","logo_path":"/d.png"},
                {"provider_name":"E","logo_path":"/e.png"}
              ],
              "rent":[{"provider_name":"R1","logo_path":"/r1.png"},{"logo_path":"/noname.png"}],
              "buy":[
                {"provider_name":"B1","logo_path":"/b1.png"},
                {"provider_name":"B2","logo_path":"/b2.png"},
                {"provider_name":"B3","logo_path":"/b3.png"},
                {"provider_name":"B4","logo_path":"/b4.png"},
                {"provider_name":"B5","logo_path":"/b5.png"}
              ]
            }}}}""",
        )
        val p = TmdbMapper.watchProviders(raw, "FR")!!
        assertEquals("", p.link)
        assertEquals(4, p.free.size)
        assertEquals(listOf("R1"), p.rent.map { it.name })
        assertEquals(4, p.buy.size)
    }

    @Test
    fun collectionPartsFiltreTrieEtInclutCourant() {
        val col = obj(
            """{"id":726871,"name":"Dune","parts":[
              {"id":693134,"title":"Dune 2","poster_path":"/d2.jpg","release_date":"2024-02-28"},
              {"id":438631,"title":"Dune 1","poster_path":"/d1.jpg","release_date":"2021-09-15"},
              {"id":999,"title":"Dune 3","poster_path":"/d3.jpg","release_date":"2099-01-01"},
              {"id":998,"title":"Futur courant","poster_path":"/dc.jpg","release_date":"2099-05-01"},
              {"id":997,"title":"Sans affiche","poster_path":null,"release_date":"2020-01-01"},
              {"id":996,"title":"Sans date","poster_path":"/sd.jpg"}
            ]}""",
        )
        val parts = TmdbMapper.collectionParts(col, currentId = "998", ctx = fr, today = "2026-12-15")
        assertEquals(listOf("438631", "693134", "998"), parts.map { it.id })
        assertTrue(parts.all { it.type == MediaType.Movie })
    }

    @Test
    fun detailSerieEtClassificationsEtEpisodes() {
        val tv = obj(
            """{
              "id":10,"name":"Série","original_name":"Original Show","original_language":"en","first_air_date":"2022-05-01",
              "last_episode_to_air":{"runtime":45},"episode_run_time":[],
              "belongs_to_collection":{"id":0,"name":"Ignored"},
              "seasons":[
                {"season_number":0,"name":"Bonus","episode_count":2},
                {"season_number":1,"name":"S1","episode_count":8,"poster_path":"/s1.jpg"},
                {"season_number":2,"name":"Vide","episode_count":0}
              ],
              "release_dates":{"results":[]},
              "content_ratings":{"results":[{"iso_3166_1":"FR","rating":"U"}]}
            }""",
        )
        val d = TmdbMapper.detail(tv, MediaType.Series, fr, ui, "2026-12-15")
        assertEquals("Original Show", d.originalTitle)
        assertNull(d.collectionId)
        assertEquals(45, d.runtimeMin)
        assertEquals("Tous publics", d.certification)
        assertEquals(listOf(1, 0), d.seasons.map { it.number })
        assertNull(d.providers)

        assertNull(TmdbMapper.certLabel("", ui))
        assertEquals("-12", TmdbMapper.certLabel("12", ui))
        assertEquals("PG-13", TmdbMapper.certLabel("PG-13", ui))

        val eps = TmdbMapper.seasonEpisodes(
            obj("""{"episodes":[{"episode_number":1,"name":"Ep 1","overview":"O","still_path":"/st.jpg","runtime":42,"air_date":"2022-05-01"},{"episode_number":2}]}"""),
            1,
            ui,
        )
        assertEquals(2, eps.size)
        assertEquals("Ep 1", eps[0].title)
        assertEquals("https://image.tmdb.org/t/p/w500/st.jpg", eps[0].stillUrl)
        assertEquals(42, eps[0].runtimeMin)
        assertEquals(ui.episodeNumber(2), eps[1].title)
    }
}
