package app.laststream.core.tmdb

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class TitlesTest {
    private val fr = LocaleContext()
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    @Test
    fun traductionDuPaysPlutotQueQuebecoise() {
        val raw = obj("""{"title":"La Matrice","original_title":"The Matrix","original_language":"en","translations":{"translations":[
            {"iso_3166_1":"CA","iso_639_1":"fr","data":{"title":"La Matrice"}},{"iso_3166_1":"FR","iso_639_1":"fr","data":{"title":"Matrix"}}]}}""")
        assertEquals("Matrix", Titles.display(raw, fr))
        assertEquals("La Matrice", Titles.display(raw, fr.copy(country = "CA")))
    }

    @Test
    fun sansTraductionTitreOriginalLatin() {
        val raw = obj("""{"title":"Parasite (québécois)","original_title":"Parasite","original_language":"en","translations":{"translations":[]}}""")
        assertEquals("Parasite", Titles.display(raw, fr))
        val ko = obj("""{"title":"Parasite","original_title":"기생충","original_language":"ko","translations":{"translations":[]}}""")
        assertEquals("Parasite", Titles.display(ko, fr)) // alphabet non latin : titre rendu par TMDB
    }

    @Test
    fun langueOriginaleOuReglageVo() {
        val raw = obj("""{"title":"Le Fabuleux Destin","original_title":"Le Fabuleux Destin d'Amélie Poulain","original_language":"fr"}""")
        assertEquals("Le Fabuleux Destin d'Amélie Poulain", Titles.display(raw, fr))
        val en = obj("""{"title":"Les Évadés","original_title":"The Shawshank Redemption","original_language":"en"}""")
        assertEquals("Les Évadés", Titles.display(en, fr))
        assertEquals("The Shawshank Redemption", Titles.display(en, fr.copy(preferOriginal = true)))
    }

    @Test
    fun rangDesLogos() {
        assertEquals(0, Titles.logoRank("en", "en", original = true, lang = "fr"))
        assertEquals(1, Titles.logoRank(null, "en", original = true, lang = "fr"))
        assertNull(Titles.logoRank("fr", "en", original = true, lang = "fr"))
        assertEquals(0, Titles.logoRank("fr", "en", original = false, lang = "fr"))
        assertNull(Titles.logoRank(null, "en", original = false, lang = "fr"))
    }

    @Test
    fun logoDuTitreOriginal() {
        val raw = obj("""{"id":1,"title":"Seven","original_title":"Se7en","original_language":"en","translations":{"translations":[]},
            "images":{"logos":[{"file_path":"/fr.png","iso_639_1":"fr"},{"file_path":"/none.png","iso_639_1":null},{"file_path":"/en.png","iso_639_1":"en","vote_average":1}]}}""")
        val s = TmdbMapper.summary(raw, fr)!!
        assertEquals("Se7en", s.title)
        assertEquals("https://image.tmdb.org/t/p/w500/en.png", s.logoUrl)
    }

    @Test
    fun imagesJamaisOriginal() {
        assertEquals("https://image.tmdb.org/t/p/w500/a.jpg", TmdbImages.medium("/a.jpg"))
        assertEquals("https://image.tmdb.org/t/p/w1280/a.jpg", TmdbImages.large("/a.jpg"))
        assertEquals("https://image.tmdb.org/t/p/w92/a.jpg", TmdbImages.small("a.jpg"))
        assertEquals("https://image.tmdb.org/t/p/w500/a.jpg", TmdbImages.medium("https://image.tmdb.org/t/p/original/a.jpg"))
        assertNull(TmdbImages.medium(""))
        assertEquals("/a.jpg", TmdbImages.pathOf("https://image.tmdb.org/t/p/w342/a.jpg"))
        assertNull(TmdbImages.pathOf("https://autre.example/t/p/w342/a.jpg"))
    }

    @Test
    fun bandesAnnoncesEtCertificationFilm() {
        val raw = obj(
            """{
              "videos":{"results":[
                {"site":"Vimeo","key":"v1","type":"Trailer","iso_639_1":"fr","official":true},
                {"site":"YouTube","key":"clip1","type":"Clip","iso_639_1":"fr","official":true},
                {"site":"YouTube","key":"enTeaser","type":"Teaser","iso_639_1":"en","official":false,"published_at":"2023-01-01"},
                {"site":"YouTube","key":"frTrailer","type":"Trailer","iso_639_1":"fr","official":true,"name":"Bande-annonce VF","published_at":"2024-05-01"}
              ]},
              "release_dates":{"results":[
                {"iso_3166_1":"US","release_dates":[{"certification":"PG-13"}]},
                {"iso_3166_1":"FR","release_dates":[{"certification":""},{"certification":"12"}]}
              ]}
            }""",
        )
        val list = TmdbMapper.trailers(raw, "fr")
        assertEquals(listOf("frTrailer", "enTeaser"), list.map { it.key })
        assertEquals("Bande-annonce VF", list[0].name)
        assertEquals("Trailer", list[0].type)
        assertEquals("fr", list[0].lang)
        assertEquals(true, list[0].official)
        assertEquals("2024-05-01", list[0].publishedAt)
        assertEquals(false, list[1].official)
        assertEquals("frTrailer", TmdbMapper.pickTrailer(raw, "fr"))
        assertNull(TmdbMapper.pickTrailer(obj("{}"), "fr"))
        assertEquals("12", TmdbMapper.certification(raw, app.laststream.core.model.MediaType.Movie, "FR"))
        assertNull(TmdbMapper.certification(raw, app.laststream.core.model.MediaType.Movie, "DE"))
    }
}
