package app.laststream.ui.screens.player

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SubtitleFilePickerTest {
    @Test
    fun `le chemin choisi dans la boite de dialogue est complet, annuler ne donne rien`() {
        assertNull(chosenPath(null, null))
        assertNull(chosenPath("/tmp", null))
        assertEquals(java.io.File("/tmp", "a.srt").absolutePath, chosenPath("/tmp", "a.srt"))
    }

    @Test
    fun `seules les extensions de sous-titres sont proposees, le bureau sait choisir un fichier`() {
        assertTrue(subtitleFileName("Film.FR.srt"))
        assertEquals(false, subtitleFileName("film.mkv"))
        assertTrue(subtitleFileName("Film.VTT"))
        assertNull(chosenPath(null, "a.srt"))
    }
}
