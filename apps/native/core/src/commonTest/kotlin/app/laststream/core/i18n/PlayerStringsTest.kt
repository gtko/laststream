package app.laststream.core.i18n

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class PlayerStringsTest {
    private fun values(s: PlayerStrings) = s.toString().removePrefix("PlayerStrings(").removeSuffix(")").split(", ").map { it.substringAfter('=') }

    @Test
    fun deuxLanguesCompletes() {
        assertTrue(values(PlayerTexts.fr).all { it.isNotBlank() })
        assertTrue(values(PlayerTexts.en).all { it.isNotBlank() })
        assertNotEquals(PlayerTexts.fr.skipIntro, PlayerTexts.en.skipIntro)
        assertTrue("{n}" in PlayerTexts.fr.nextEpisodeIn && "{n}" in PlayerTexts.en.nextEpisodeIn)
        assertTrue("{path}" in PlayerTexts.fr.clipSaved && "{path}" in PlayerTexts.en.clipSaved)
    }

    @Test
    fun suitLaLangueDeLInterface() {
        assertEquals(if (Strings.current.code == "en") PlayerTexts.en else PlayerTexts.fr, PlayerTexts.current)
    }
}
