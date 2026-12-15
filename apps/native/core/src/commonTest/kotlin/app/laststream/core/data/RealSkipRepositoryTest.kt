package app.laststream.core.data

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertTrue

class RealSkipRepositoryTest {
    @Test
    fun stubRenvoieAucunSegment() = runTest {
        assertTrue(RealSkipRepository().segments(MediaType.Series, "tt0944947", EpisodeRef(1, 1)).isEmpty())
    }
}
