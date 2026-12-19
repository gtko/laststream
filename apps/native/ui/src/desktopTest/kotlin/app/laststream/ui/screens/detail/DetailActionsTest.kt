package app.laststream.ui.screens.detail

import app.laststream.core.i18n.Strings
import kotlin.test.Test
import kotlin.test.assertEquals

class DetailActionsTest {
    @Test
    fun texteDeReprise() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals("Reprendre à 4:00 · reste 25 min", resumeText("Reprendre à 4:00", 25))
        assertEquals("reste 1 h 25", resumeText(null, 85))
        assertEquals("Reprendre à 4:00", resumeText("Reprendre à 4:00", null))
        assertEquals("", resumeText(null, null))
        Strings.current = Strings.forLanguage("en")
        assertEquals("Resume at 4:00 · 25 min left", resumeText(DetailStrings.resumeAt("4:00"), 25))
        Strings.current = Strings.forLanguage("fr")
    }
}
