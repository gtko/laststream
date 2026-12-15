package app.laststream.core.demo

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DemoSkipRepositoryTest {
    @Test
    fun uneIntroPourUnEpisodeEtRienPourUnFilm() = runTest {
        val repo = DemoSkipRepository()
        assertEquals(listOf(SkipSegment(SkipKind.Intro, 0.0, 60.0)), repo.segments(MediaType.Series, "tt0944947", EpisodeRef(1, 1)))
        assertTrue(repo.segments(MediaType.Movie, "tt0133093", null).isEmpty())
        assertTrue(repo.segments(MediaType.Series, "tt0944947", null).isEmpty())
    }
}
