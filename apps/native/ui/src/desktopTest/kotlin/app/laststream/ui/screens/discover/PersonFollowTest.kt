package app.laststream.ui.screens.discover

import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.model.FollowKind
import app.laststream.core.model.FollowedItem
import app.laststream.core.repo.FollowRepository
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Suivi d'une personnalité depuis sa fiche : lecture, bascule, échecs sans changement d'état. */
class PersonFollowTest {
    @Test
    fun suivrePuisNePlusSuivre() = runBlocking {
        val repo = DemoFollowRepository()
        val state = PersonFollow(repo, "287", "Brad Pitt")
        assertNull(state.following)
        assertFalse(state.toggle())
        state.load()
        assertEquals(false, state.following)
        assertTrue(state.toggle())
        assertEquals(true, state.following)
        assertTrue(repo.isFollowing(FollowKind.Person, "287"))
        assertTrue(state.toggle())
        assertFalse(repo.isFollowing(FollowKind.Person, "287"))
    }

    @Test
    fun unePanneGardeLEtat() = runBlocking {
        var readFails = true
        val broken = object : FollowRepository {
            override suspend fun list(): List<FollowedItem> = emptyList()
            override suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean = if (readFails) error("réseau") else false
            override suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean) = error("réseau")
        }
        val state = PersonFollow(broken, "287", "Brad Pitt")
        state.load()
        assertNull(state.following)
        readFails = false
        state.load()
        assertFalse(state.toggle())
        assertEquals(false, state.following)
    }
}
