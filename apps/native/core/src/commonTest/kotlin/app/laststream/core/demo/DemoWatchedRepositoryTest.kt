package app.laststream.core.demo

import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DemoWatchedRepositoryTest {
    private val matrix = TitleSummary("603", MediaType.Movie, "Matrix", 1999)
    private val got = TitleSummary("1399", MediaType.Series, "Le Trône de fer", 2011)

    @Test
    fun marqueUnFilmVuPuisLeRetire() = runTest {
        val repo = DemoWatchedRepository()
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
        repo.setWatched(MediaType.Movie, "603", watched = true)
        assertTrue(repo.isWatched(MediaType.Movie, "603"))
        assertEquals(listOf("603"), repo.watched().map { it.tmdbId })
        repo.setWatched(MediaType.Movie, "603", watched = false)
        assertFalse(repo.isWatched(MediaType.Movie, "603"))
        assertTrue(repo.watched().isEmpty())
    }

    @Test
    fun unEpisodeVuN_estPasLaSerieEntiere() = runTest {
        val repo = DemoWatchedRepository()
        repo.setWatched(MediaType.Series, "1399", EpisodeRef(1, 2), watched = true)
        assertTrue(repo.isWatched(MediaType.Series, "1399", EpisodeRef(1, 2)))
        assertFalse(repo.isWatched(MediaType.Series, "1399", EpisodeRef(1, 3)))
        assertFalse(repo.isWatched(MediaType.Series, "1399"))
        // Une série avec plusieurs épisodes vus n'apparaît qu'une fois dans l'historique.
        repo.setWatched(MediaType.Series, "1399", EpisodeRef(1, 3), watched = true)
        assertEquals(1, repo.watched().size)
    }

    @Test
    fun listesSansDoublonsEtRetraitParIdentifiant() = runTest {
        val repo = DemoWatchedRepository()
        repo.setWatchLater(matrix, inList = true)
        repo.setWatchLater(matrix, inList = true)
        assertEquals(listOf(matrix), repo.watchLater())
        repo.setWatchLater(matrix, inList = false)
        assertTrue(repo.watchLater().isEmpty())

        repo.setInLibrary(got, inList = true)
        assertEquals(listOf(got), repo.library())
        repo.setInLibrary(got, inList = false)
        assertTrue(repo.library().isEmpty())

        repo.setHidden(matrix, hidden = true)
        assertEquals(listOf(matrix), repo.hidden())
        repo.setHidden(matrix, hidden = false)
        assertTrue(repo.hidden().isEmpty())
    }

    @Test
    fun lesListesRenvoientUneCopie() = runTest {
        val repo = DemoWatchedRepository()
        repo.setInLibrary(matrix, inList = true)
        val snapshot = repo.library()
        repo.setInLibrary(got, inList = true)
        assertEquals(listOf(matrix), snapshot)
    }
}
