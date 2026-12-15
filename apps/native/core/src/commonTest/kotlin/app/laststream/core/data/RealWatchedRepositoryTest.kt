package app.laststream.core.data

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RealWatchedRepositoryTest {
    @Test
    fun stubSansDonneesNiEcriture() = runTest {
        val repo = RealWatchedRepository()
        val title = TitleSummary("603", MediaType.Movie, "Matrix")
        repo.setWatched(MediaType.Movie, "603", watched = true)
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
        assertTrue(repo.watched().isEmpty())
        repo.setWatchLater(title, inList = true)
        repo.setInLibrary(title, inList = true)
        repo.setHidden(title, hidden = true)
        assertTrue(repo.watchLater().isEmpty() && repo.library().isEmpty() && repo.hidden().isEmpty())
    }
}
