package app.laststream.core.tmdb

import app.laststream.core.model.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HomeRowsTest {
    private val dec = RowContext("FR", "2026-12-15")

    @Test
    fun saisons() {
        val ids = HomeRows.homeRows(dec, kid = false).map { it.id }
        assertTrue("noel" in ids && "halloween" !in ids)
        assertEquals("films", ids.first())
        val oct = HomeRows.homeRows(dec.copy(today = "2026-10-03"), kid = false).map { it.id }
        assertTrue("halloween" in oct && "noel" !in oct)
    }

    @Test
    fun profilEnfant() {
        val kid = HomeRows.homeRows(dec.copy(kidMaxAge = 10), kid = true)
        assertEquals("dessins", kid.first().id)
        val src = kid.first().source as RowSource.Discover
        val p = src.params(dec.copy(kidMaxAge = 10))
        assertEquals("10", p["certification.lte"])
        assertEquals("FR", p["certification_country"])
        assertEquals("16", p["with_genres"])
        assertEquals("PG", HomeRows.certLteFor("CA", 12))
        assertEquals("16", HomeRows.certLteFor("BE", 18))
        assertNull(HomeRows.certLteFor("US", 12))
    }

    @Test
    fun filtres() {
        val row = HomeRows.byId("trending-day")!!
        fun raw(s: String) = Json.parseToJsonElement(s).jsonObject
        assertTrue(HomeRows.keep(raw("""{"id":1,"release_date":"2026-01-01","vote_count":500}"""), MediaType.Movie, row, "2026-12-15", true))
        assertFalse(HomeRows.keep(raw("""{"id":1,"release_date":"2027-01-01","vote_count":500}"""), MediaType.Movie, row, "2026-12-15", true))
        assertFalse(HomeRows.keep(raw("""{"id":1,"first_air_date":"2020-01-01","vote_count":500,"genre_ids":[10767]}"""), MediaType.Series, row, "2026-12-15", true))
        assertFalse(HomeRows.keep(raw("""{"id":1,"first_air_date":"2020-01-01","vote_count":50}"""), MediaType.Series, row, "2026-12-15", true))
        val soon = HomeRows.byId("soon-streaming")!!
        assertTrue(HomeRows.keep(raw("""{"id":1,"release_date":"2027-01-01","vote_count":500}"""), MediaType.Movie, soon, "2026-12-15", true))
        assertEquals("Top 10 movies", HomeRows.byId("top-films")!!.title("en"))
    }

    /** Votes et genres : bornes du filtre qualité, titre sans nombre de votes accepté. */
    @Test
    fun filtreQualite() {
        fun raw(json: String) = Json.parseToJsonElement(json).jsonObject
        assertTrue(HomeRows.passesQuality(raw("""{"vote_count":200,"genre_ids":[18]}"""), MediaType.Movie))
        assertFalse(HomeRows.passesQuality(raw("""{"vote_count":199}"""), MediaType.Movie))
        assertTrue(HomeRows.passesQuality(raw("""{"vote_count":100}"""), MediaType.Series))
        assertFalse(HomeRows.passesQuality(raw("""{"vote_count":99}"""), MediaType.Series))
        assertTrue(HomeRows.passesQuality(raw("{}"), MediaType.Movie))
        assertFalse(HomeRows.passesQuality(raw("""{"vote_count":9000,"genre_ids":[18,10764]}"""), MediaType.Series))
    }

    /** Chaque rangée des pages Films et Séries existe, et a un titre dans les deux langues. */
    @Test
    fun rangeesDesPagesEtTitres() {
        assertEquals(HomeRows.MOVIES_HUB + HomeRows.SERIES_HUB, (HomeRows.MOVIES_HUB + HomeRows.SERIES_HUB).mapNotNull { HomeRows.byId(it)?.id })
        assertTrue((HomeRows.ADULT + HomeRows.KID).all { it.fr.isNotBlank() && it.en.isNotBlank() && it.title("en") == it.en && it.title("fr") == it.fr })
        assertTrue(HomeRows.byId("cinema")!!.cinema && !HomeRows.byId("films")!!.cinema)
        assertEquals(10, HomeRows.byId("top-films")!!.minItems)
    }
}
