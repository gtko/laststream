package app.laststream.core.tmdb

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MovieAvailabilityTest {

    @Test
    fun cinemaOnlyRecentMovieIsNotAvailableAndHasCinemaSince() {
        val regions = listOf(
            ReleaseRegion("FR", listOf(ReleaseDateEntry(type = 3, releaseDate = "2026-11-20"))),
        )
        val av = MovieAvailabilityRules.evaluate(regions, "FR", "2026-11-20", "2026-12-18", providers = false)
        assertFalse(av.available)
        assertEquals("2026-11-20", av.cinemaSince)
    }

    @Test
    fun digitalReleaseOrWatchProviderMakesMovieAvailable() {
        val regions = listOf(
            ReleaseRegion(
                "FR",
                listOf(
                    ReleaseDateEntry(type = 3, releaseDate = "2026-10-01"),
                    ReleaseDateEntry(type = 4, releaseDate = "2026-12-10"),
                ),
            ),
        )
        val byDigital = MovieAvailabilityRules.evaluate(regions, "FR", "2026-10-01", "2026-12-18", providers = false)
        assertTrue(byDigital.available)
        assertNull(byDigital.cinemaSince)

        val cinemaOnly = listOf(ReleaseRegion("FR", listOf(ReleaseDateEntry(type = 3, releaseDate = "2026-12-01"))))
        val byProvider = MovieAvailabilityRules.evaluate(cinemaOnly, "FR", "2026-12-01", "2026-12-18", providers = true)
        assertTrue(byProvider.available)
        assertNull(byProvider.cinemaSince)
    }

    @Test
    fun classicTheatricalOverTwoYearsCountsAsAvailable() {
        val regions = listOf(ReleaseRegion("FR", listOf(ReleaseDateEntry(type = 3, releaseDate = "2020-05-01"))))
        val av = MovieAvailabilityRules.evaluate(regions, "FR", "2020-05-01", "2026-12-18", providers = false)
        assertTrue(av.available)
        assertNull(av.cinemaSince)
    }

    @Test
    fun fallbackToUsAndPrimaryDateWhenRegionMissing() {
        val usOnly = listOf(ReleaseRegion("US", listOf(ReleaseDateEntry(type = 5, releaseDate = "2026-12-01"))))
        val av = MovieAvailabilityRules.evaluate(usOnly, "FR", "2026-11-01", "2026-12-18", providers = false)
        assertTrue(av.available)

        val empty = MovieAvailabilityRules.evaluate(emptyList(), "FR", "2026-11-01", "2026-12-18", providers = false)
        assertTrue(empty.available)

        val future = MovieAvailabilityRules.evaluate(emptyList(), "FR", "2027-01-15", "2026-12-18", providers = false)
        assertFalse(future.available)
    }

    @Test
    fun fromTmdbMovieParsesReleaseDatesAndProviders() {
        val raw = Json.parseToJsonElement(
            """
            {
              "release_date": "2026-12-01",
              "release_dates": {
                "results": [
                  { "iso_3166_1": "FR", "release_dates": [{ "type": 3, "release_date": "2026-12-01T00:00:00.000Z" }] }
                ]
              },
              "watch/providers": {
                "results": {
                  "FR": { "flatrate": [{ "provider_id": 8 }] }
                }
              }
            }
            """.trimIndent(),
        ).jsonObject
        val withProvider = MovieAvailabilityRules.fromTmdbMovie(raw, "FR", "2026-12-18")
        assertTrue(withProvider.available)

        val withoutProvider = MovieAvailabilityRules.fromTmdbMovie(raw, "BE", "2026-12-18")
        assertFalse(withoutProvider.available)
        assertEquals("2026-12-01", withoutProvider.cinemaSince)
    }

    @Test
    fun needsCheckMatches150DayWindow() {
        assertTrue(MovieAvailabilityRules.needsCheck("2026-11-01", "2026-12-18"))
        assertTrue(MovieAvailabilityRules.needsCheck(null, "2026-12-18"))
        assertTrue(MovieAvailabilityRules.needsCheck("bad-date", "2026-12-18"))
        assertTrue(MovieAvailabilityRules.needsCheck("2026-07-21", "2026-12-18")) // exactement 150 jours
        assertFalse(MovieAvailabilityRules.needsCheck("2026-07-20", "2026-12-18")) // 151 jours
        assertFalse(MovieAvailabilityRules.needsCheck("2025-01-01", "2026-12-18"))
    }

    @Test
    fun daysBetweenAndBoundariesKillMutants() {
        assertEquals(1L, MovieAvailabilityRules.daysBetween("2026-01-01", "2026-01-02"))
        assertEquals(2L, MovieAvailabilityRules.daysBetween("2024-02-28", "2024-03-01")) // année bissextile
        assertEquals(365L, MovieAvailabilityRules.daysBetween("2025-01-01", "2026-01-01"))
        assertNull(MovieAvailabilityRules.daysBetween("short", "2026-01-01"))
        assertNull(MovieAvailabilityRules.daysBetween("2026/01/01", "2026-01-01"))
        assertNull(MovieAvailabilityRules.daysBetween("2026-13-01", "2026-01-01"))
        assertNull(MovieAvailabilityRules.daysBetween("2026-01-32", "2026-01-01"))
        assertNull(MovieAvailabilityRules.daysBetween("2026-01-01", "invalid"))

        assertFalse(MovieAvailabilityRules.releasedByDate(null, "2026-12-18"))
        assertFalse(MovieAvailabilityRules.releasedByDate("", "2026-12-18"))
        assertTrue(MovieAvailabilityRules.releasedByDate("2026-12-18", "2026-12-18"))
        assertFalse(MovieAvailabilityRules.releasedByDate("2026-12-19", "2026-12-18"))

        // Borne exacte de 730 jours (2 ans) : 730 reste au cinéma, 731 passe disponible.
        val at730 = listOf(ReleaseRegion("FR", listOf(ReleaseDateEntry(type = 3, releaseDate = "2024-12-18"))))
        assertFalse(MovieAvailabilityRules.evaluate(at730, "FR", "2024-12-18", "2026-12-18", providers = false).available)
        val at731 = listOf(ReleaseRegion("FR", listOf(ReleaseDateEntry(type = 3, releaseDate = "2024-12-17"))))
        assertTrue(MovieAvailabilityRules.evaluate(at731, "FR", "2024-12-17", "2026-12-18", providers = false).available)

        // Repli sur n'importe quelle région + sortie numérique future ignorée + providers vides.
        val deOnly = listOf(
            ReleaseRegion(
                "DE",
                listOf(
                    ReleaseDateEntry(type = 4, releaseDate = "2027-01-01"),
                    ReleaseDateEntry(type = 1, releaseDate = "2026-11-01"),
                ),
            ),
        )
        val avDe = MovieAvailabilityRules.evaluate(deOnly, "FR", "2026-11-01", "2026-12-18", providers = false)
        assertFalse(avDe.available)
        assertEquals("2026-11-01", avDe.cinemaSince)

        val emptyProv = Json.parseToJsonElement("""{"results":{"FR":{"flatrate":[],"rent":[]}}}""").jsonObject
        assertFalse(MovieAvailabilityRules.hasProviders(emptyProv, "FR"))
        assertFalse(MovieAvailabilityRules.hasProviders(null, "FR"))
    }
}
