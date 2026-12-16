package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Sorties du calendrier (types TMDB, date la plus proche par support, jour sélectionné) et périodes de la rétrospective. */
class CalendarReleasesTest {

    @Test
    fun typesDeSortieTmdb() {
        assertEquals(listOf(ReleaseKind.Cinema, ReleaseKind.Cinema, ReleaseKind.Cinema), listOf(1, 2, 3).map(Calendar::releaseKind))
        assertEquals(ReleaseKind.Streaming, Calendar.releaseKind(4))
        assertEquals(ReleaseKind.Physical, Calendar.releaseKind(5))
        assertEquals(ReleaseKind.Tv, Calendar.releaseKind(6))
    }

    @Test
    fun sortiesDUnFilm() {
        val dates = listOf(3 to "2025-05-10T00:00:00Z", 2 to "2025-05-01", 4 to "2025-08-20T00:00:00.000Z", 5 to "court")
        assertEquals(
            listOf("2025-05-01" to ReleaseKind.Cinema, "2025-08-20" to ReleaseKind.Streaming),
            Calendar.movieReleases(dates, "2024-01-01"),
        )
        assertEquals(listOf("2024-01-01" to ReleaseKind.Cinema), Calendar.movieReleases(emptyList(), "2024-01-01T00:00"))
        assertEquals(emptyList(), Calendar.movieReleases(emptyList(), "2024"))
        assertEquals(emptyList(), Calendar.movieReleases(emptyList(), null))
    }

    @Test
    fun jourSelectionne() {
        val title = TitleSummary("1", MediaType.Movie, "Film")
        val events = listOf(CalEvent("2025-06-18", CalKind.Movie, title), CalEvent("2025-06-09", CalKind.Movie, title), CalEvent("2025-07-01", CalKind.Movie, title))
        assertEquals(CivilDate(2025, 6, 3), Calendar.selectedDate(2025, 6, events, CivilDate(2025, 6, 3)))
        assertEquals(CivilDate(2025, 6, 9), Calendar.selectedDate(2025, 6, events, CivilDate(2025, 5, 30)))
        assertEquals(CivilDate(2025, 8, 1), Calendar.selectedDate(2025, 8, events, CivilDate(2025, 5, 30)))
    }

    @Test
    fun periodesDeLaRetrospective() {
        assertEquals(2025, Retro.yearFor(CivilDate(2025, 12, 2)))
        assertEquals(2024, Retro.yearFor(CivilDate(2025, 3, 2)))
        assertEquals(2024 to 12, Retro.recapMonthFor(CivilDate(2025, 1, 5)))
        assertEquals(2025 to 4, Retro.recapMonthFor(CivilDate(2025, 5, 5)))
        assertTrue(Retro.isSeason(CivilDate(2025, 1, 5)))
        assertTrue(Retro.isSeason(CivilDate(2025, 12, 5)))
        assertFalse(Retro.isSeason(CivilDate(2025, 6, 5)))
    }

    @Test
    fun lecturesDUnePeriode() {
        val day = 86_400_000L
        val jan = CivilDate(2025, 1, 15).epochDay * day
        val mar = CivilDate(2025, 3, 2).epochDay * day
        val old = CivilDate(2024, 3, 2).epochDay * day
        val plays = listOf(YearPlay(MediaType.Movie, "b", at = mar), YearPlay(MediaType.Movie, "a", at = jan), YearPlay(MediaType.Movie, "c", at = old))
        assertEquals(listOf("a", "b"), Retro.ofPeriod(plays, 2025, null, 0).map { it.id })
        assertEquals(listOf("b"), Retro.ofPeriod(plays, 2025, 3, 0).map { it.id })
        assertEquals(emptyList(), Retro.ofPeriod(plays, 2023, null, 0))
    }
}
