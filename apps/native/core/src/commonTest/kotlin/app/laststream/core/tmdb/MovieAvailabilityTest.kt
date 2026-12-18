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
        assertFalse(MovieAvailabilityRules.needsCheck("2025-01-01", "2026-12-18"))
    }
}
