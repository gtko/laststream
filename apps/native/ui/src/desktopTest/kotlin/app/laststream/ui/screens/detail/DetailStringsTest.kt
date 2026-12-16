package app.laststream.ui.screens.detail

import app.laststream.core.i18n.Strings
import kotlin.test.Test
import kotlin.test.assertEquals

class DetailStringsTest {
    @Test
    fun libellesSuiventLaLangue() {
        Strings.current = Strings.forLanguage("fr")
        assertEquals("Suivre", DetailStrings.follow)
        assertEquals("Marqué comme vu", DetailStrings.watchedToast(true))
        assertEquals("Marqué comme non vu", DetailStrings.watchedToast(false))
        Strings.current = Strings.forLanguage("en")
        assertEquals("Follow", DetailStrings.follow)
        assertEquals("Resume at 1:02:03", DetailStrings.resumeAt("1:02:03"))
        Strings.current = Strings.forLanguage("fr")
    }
}
