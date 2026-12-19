package app.laststream.ui.screens.player

import app.laststream.core.model.PlayRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Notes de la séance sur les données de démonstration : chargement, bulles franchies, pose, envoi aussi en message, retrait. */
class PlayerNotesTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    @Test
    fun chargementBullesPoseEtRetrait() {
        val g = PlayerGraph()
        val n = PlayerNotes(g, scope)
        n.onLoad(PlayRequest(g.movie.copy(id = "tt1")))
        assertFalse(n.available)
        var ok: Boolean? = null
        n.post(10.0, true, "😂", null) { ok = it }
        assertEquals(false, ok)
        n.onLoad(PlayRequest(g.movie))
        assertTrue(n.available)
        assertEquals(3, n.notes.size)
        n.onLoad(PlayRequest(g.movie))
        assertEquals(3, n.notes.size, "pas de rechargement du même titre")
        n.onPosition(40.0)
        n.onPosition(42.5)
        assertEquals(listOf("Camille"), n.flash.map { it.authorName })
        n.onPosition(41.0)
        n.onPosition(43.0)
        assertEquals(1, n.flash.size, "une note n'est montrée qu'une fois")
        n.post(120.0, false, "Quelle scène", "f1") { ok = it }
        assertEquals(true, ok)
        val mine = n.notes.first { it.body == "Quelle scène" }
        assertTrue(n.isMine(mine) || mine.authorPid != null)
        n.post(130.0, false, "   ", null) { ok = it }
        assertEquals(false, ok)
        n.delete(mine.id)
        assertTrue(n.notes.none { it.id == mine.id })
        assertNull(PlayerNotes(g, scope).watchingFriend())
        n.watchingFriend()
    }
}
