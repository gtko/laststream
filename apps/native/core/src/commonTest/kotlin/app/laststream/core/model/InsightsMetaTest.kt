package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Statistiques et rétrospective avec les données TMDB des titres : genres, décennies, personnes, séries finies. */
class InsightsMetaTest {
    private val day = Civil.DAY_MS
    /** 2026-12-01 21:00 UTC. */
    private val base = 20_788L * day + 21 * 3_600_000L

    private val metas = mapOf(
        "movie:1" to TitleMeta("movie:1", "Le Phare", year = 1994, runtime = 120, genres = listOf("Drame", "Mystère"),
            people = listOf(PersonRef("p1", "Ana Lima", PersonRole.Cast), PersonRef("d1", "Jo Real", PersonRole.Director))),
        "movie:2" to TitleMeta("movie:2", "Les Dunes", year = 2012, runtime = 100, genres = listOf("Drame"),
            people = listOf(PersonRef("p1", "Ana Lima", PersonRole.Cast))),
        "tv:3" to TitleMeta("tv:3", "La Côte", year = 2024, episodeRuntime = 45, episodes = 4, genres = listOf("Policier"),
            people = listOf(PersonRef("d1", "Jo Real", PersonRole.Creator), PersonRef("p2", "Tom Hale", PersonRole.Cast))),
        "tv:4" to TitleMeta("tv:4", "Le Port", year = 2020, episodeRuntime = 30, episodes = 10),
    )

    @Test
    fun statistiquesAvecMetadonnees() {
        val all = listOf(
            WatchedTitle(MediaType.Movie, "1", 1, base),
            WatchedTitle(MediaType.Movie, "2", 1, base - day),
            WatchedTitle(MediaType.Series, "3", 4, base - 2 * day),
            WatchedTitle(MediaType.Series, "4", 2, base - 3 * day),
            WatchedTitle(MediaType.Movie, "5", 1),
        )
        val r = Stats.compute(all, metas, base)
        assertEquals(4, r.totals.detailed)
        assertEquals(1, r.totals.seriesDone, "La Côte : 4 épisodes sur 4")
        assertEquals(1, r.totals.seriesOngoing)
        assertEquals(120 + 100 + 4 * 45 + 2 * 30 + 110, r.totals.minutes, "film sans fiche : médiane des films connus")
        assertEquals("Drame" to 2, r.genres.first())
        assertEquals(listOf(1990, 2000, 2010, 2020).map { it to (if (it == 2000) 0 else if (it == 2020) 2 else 1) }, r.decades)
        val jo = r.people.first { it.id == "d1" }
        assertEquals(PersonRole.Director, jo.role, "le rôle de réalisateur prime sur le casting")
        assertEquals(2, jo.titles)
        assertEquals("La Côte", r.topSeries)
        assertTrue(r.streak.best >= 4)
    }

    @Test
    fun retrospectiveAvecMetadonnees() {
        val plays = listOf(
            YearPlay(MediaType.Movie, "1", minutes = 120, finished = true, at = base),
            YearPlay(MediaType.Movie, "2", minutes = 100, finished = true, at = base - day),
            YearPlay(MediaType.Series, "3", 1, 1, minutes = 45, finished = true, at = base - 2 * day),
            YearPlay(MediaType.Series, "3", 1, 2, minutes = 45, finished = true, at = base - 2 * day + 3_600_000L),
        )
        val r = Retro.compute(plays, metas, 2026, null)
        assertEquals(310, r.minutes)
        assertEquals("Drame", r.genres.first().first)
        assertEquals("Ana Lima", r.people.first().first)
        assertTrue(r.decade != null)
        assertEquals(10, Retro.best(r.months), "novembre : 190 min, décembre : 120")
        assertEquals(-1, Retro.best(List(12) { 0 }))
    }
}
