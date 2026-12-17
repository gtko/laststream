package app.laststream.core.i18n

import app.laststream.core.data.ProfileMapper
import app.laststream.core.api.ProfileDto
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class StringsTest {
    @Test
    fun choixDeLaLangue() {
        assertEquals("en", Strings.resolve("en-US", "fr").code)
        assertEquals("fr", Strings.resolve(null, "fr").code)
        assertEquals("en", Strings.resolve("", "en").code)
        assertEquals("fr", Strings.resolve(null, "de").code) // langue non traduite : français (référence)
    }

    @Test
    fun textesDesCatalogues() {
        assertEquals("Qui regarde ?", Strings.fr.whoIsWatching)
        assertEquals("Who’s watching?", Strings.en.whoIsWatching)
        assertEquals("Saison 3", Strings.fr.seasonNumber(3))
        assertEquals("1 season", Strings.en.seasonCount(1))
        assertEquals("2 seasons", Strings.en.seasonCount(2))
        assertEquals("Terminée", Strings.fr.status("Ended"))
        assertEquals("Nom d’utilisateur ou mot de passe incorrect.", Strings.fr.errorMessage("invalid_credentials"))
        assertEquals("Server unreachable.", Strings.en.errorMessage("network"))
    }

    @Test
    fun avatars() {
        val dto = ProfileDto("p", "P", avatar = "col:disney-1:stitch")
        assertEquals("https://a.b/avatars/i/disney-1/stitch.webp", ProfileMapper.toModel(dto, "https://a.b/").avatarUrl)
        assertNull(ProfileMapper.avatarUrl("col:../x:y", "https://a.b"))
        assertEquals(
            "https://api.dicebear.com/9.x/bottts/svg?seed=x&scale=70&backgroundColor=ff5a36,7b5bf5,19c3a6,f5b700,3b82f6,ec4899,22c55e,94a3b8",
            ProfileMapper.avatarUrl("dicebear:bottts:x", "https://a.b"),
        )
    }
}
