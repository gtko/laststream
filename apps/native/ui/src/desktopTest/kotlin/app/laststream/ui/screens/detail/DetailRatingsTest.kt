package app.laststream.ui.screens.detail

import app.laststream.core.demo.DemoGraph
import app.laststream.core.repo.TitleRatings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DetailRatingsTest {
    @Test
    fun pastillesDansLOrdreDuWebEtSeulementLesNotesConnues() {
        val all = TitleRatings(imdb = 8.74, rottenTomatoes = 91.4, rottenTomatoesAudience = 88.0, metacritic = 72.6, letterboxd = 4.05, tmdb = 82.0, trakt = 79.0)
        assertEquals(
            listOf("IMDb 8,7", "Rotten Tomatoes 91 %", "RT public 88 %", "Metacritic 73", "Letterboxd 4,1", "TMDB 82 %", "Trakt 79 %"),
            ratingChips(all, french = true).map { "${it.label} ${it.value}" },
        )
        assertEquals(listOf("IMDb 7.0", "RT audience 50 %"), ratingChips(TitleRatings(imdb = 7.0, rottenTomatoesAudience = 50.0), french = false).map { "${it.label} ${it.value}" })
        assertTrue(ratingChips(TitleRatings(), french = true).isEmpty())
    }

    @Test
    fun laDemoFournitDesNotesFactices() = kotlinx.coroutines.runBlocking {
        val r = DemoGraph().ratings.ratings(app.laststream.core.model.MediaType.Movie, "10378")
        assertTrue(r != null && !r.isEmpty)
    }
}
