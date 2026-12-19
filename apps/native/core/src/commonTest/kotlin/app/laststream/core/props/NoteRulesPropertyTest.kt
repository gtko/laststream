package app.laststream.core.props

import app.laststream.core.model.NoteRules
import io.kotest.property.Arb
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés des règles des notes horodatées (NoteRules.kt). */
class NoteRulesPropertyTest {
    @Test
    fun corpsNettoyeIdempotentEtBorne() = runTest {
        checkAll(PROPS, Arb.string(0..200)) { s ->
            val c = NoteRules.clean(s, false)
            if (c != null) {
                assertEquals(c, c.trim())
                assertTrue(c.isNotEmpty() && c.length <= 2 * NoteRules.MAX_TEXT)
                assertEquals(c, NoteRules.clean(c, false))
            } else {
                assertTrue(s.isBlank() || s.trim().length > NoteRules.MAX_TEXT)
            }
        }
    }

    @Test
    fun emojisAcceptesLettresRefusees() = runTest {
        checkAll(PROPS, Arb.element(listOf("😂", "🔥", "😮", "❤️", "👏")), Arb.int(0..3)) { e, pad ->
            assertEquals(e, NoteRules.clean(" ".repeat(pad) + e, true))
        }
        assertNull(NoteRules.clean("abc", true))
        assertNull(NoteRules.clean("", true))
        assertEquals("😂".repeat(140), NoteRules.clean("😂".repeat(140), false))
        assertNull(NoteRules.clean("x".repeat(141), false))
    }
}
