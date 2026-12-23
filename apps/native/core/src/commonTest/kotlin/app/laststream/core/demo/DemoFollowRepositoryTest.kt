package app.laststream.core.demo

import app.laststream.core.model.FollowKind
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DemoFollowRepositoryTest {
    @Test
    fun suitPuisArreteLeSuiviParTypeEtIdentifiant() = runTest {
        val repo = DemoFollowRepository()
        repo.setFollowing(FollowKind.Person, "287", "Brad Pitt", following = true)
        assertTrue(repo.isFollowing(FollowKind.Person, "287"))
        // Même identifiant, autre type : ce n'est pas le même suivi.
        assertFalse(repo.isFollowing(FollowKind.Movie, "287"))
        assertEquals(listOf("Brad Pitt"), repo.list().map { it.title })
        repo.setFollowing(FollowKind.Person, "287", "Brad Pitt", following = false)
        assertFalse(repo.isFollowing(FollowKind.Person, "287"))
        assertTrue(repo.list().isEmpty())
    }
}
