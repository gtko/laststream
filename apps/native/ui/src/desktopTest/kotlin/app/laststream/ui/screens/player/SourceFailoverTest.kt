package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Ordre d'essai, exclusion des sources déjà essayées, plafond et délai de démarrage. */
class SourceFailoverTest {
    private fun src(id: String, label: String = id) = StreamSource(id, label, "https://x/$id", "Addon")
    private val vf1 = src("a", "F.1080p.VFF")
    private val vo = src("b", "F.1080p.VO")
    private val vf2 = src("c", "F.720p.MULTI")
    private val ranked = listOf(vf1, vo, vf2)

    @Test fun prendLaSuivanteEnGardantLaLangue() {
        assertEquals("c", SourceFailover.next(ranked, vf1, setOf("a"), 0)?.id)
        // Source anglaise en échec : une autre non française est préférée à une française mieux classée.
        val vo2 = src("d", "F.720p.VO")
        assertEquals("d", SourceFailover.next(listOf(vf1, vo, vo2), vo, setOf("b"), 0)?.id)
        // Aucune autre source du même type : la première restante.
        assertEquals("a", SourceFailover.next(ranked, vo, setOf("b"), 0)?.id)
    }

    @Test fun excluLesSourcesDejaEssayees() {
        assertEquals("b", SourceFailover.next(ranked, vf1, setOf("a", "c"), 0)?.id)
        assertNull(SourceFailover.next(ranked, vf1, setOf("a", "b", "c"), 0))
    }

    @Test fun repliSurLOrdreDuClassementSansSourceCourante() {
        assertEquals("a", SourceFailover.next(ranked, null, emptySet(), 0)?.id)
        assertNull(SourceFailover.next(emptyList(), null, emptySet(), 0))
    }

    @Test fun plafondDeTroisEssais() {
        assertEquals("c", SourceFailover.next(ranked, vf1, setOf("a"), SourceFailover.MAX_SWITCHES - 1)?.id)
        assertNull(SourceFailover.next(ranked, vf1, setOf("a"), SourceFailover.MAX_SWITCHES))
    }

    @Test fun delaiDeDemarrage() {
        assertFalse(SourceFailover.startupTimedOut(false, SourceFailover.STARTUP_TIMEOUT_MS - 1))
        assertTrue(SourceFailover.startupTimedOut(false, SourceFailover.STARTUP_TIMEOUT_MS))
        assertFalse(SourceFailover.startupTimedOut(true, 10 * SourceFailover.STARTUP_TIMEOUT_MS))
    }
}
