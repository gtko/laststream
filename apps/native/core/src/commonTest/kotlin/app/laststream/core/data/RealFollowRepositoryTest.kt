package app.laststream.core.data

import app.laststream.core.model.FollowKind
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class RealFollowRepositoryTest {
    @Test
    fun stubSansSuiviNiEcriture() = runTest {
        val repo = RealFollowRepository()
        repo.setFollowing(FollowKind.Series, "1399", "Le Trône de fer", following = true)
        assertFalse(repo.isFollowing(FollowKind.Series, "1399"))
        assertTrue(repo.list().isEmpty())
    }
}
