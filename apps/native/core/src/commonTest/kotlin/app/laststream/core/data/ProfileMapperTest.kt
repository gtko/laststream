package app.laststream.core.data

import app.laststream.core.api.ProfileDto
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ProfileMapperTest {
    @Test
    fun resolveDirectHttpAndHttpsIncludingSvg() {
        assertEquals("https://cdn.example/a.svg", ProfileMapper.avatarUrl("https://cdn.example/a.svg", "https://api.example"))
        assertEquals("http://cdn.example/a.png", ProfileMapper.avatarUrl("  http://cdn.example/a.png  ", ""))
    }

    @Test
    fun resolveCollectionAvatarWithAndWithoutBase() {
        assertEquals(
            "https://api.example/avatars/i/pokemon/pikachu.webp",
            ProfileMapper.avatarUrl("col:pokemon:pikachu", "https://api.example/"),
        )
        assertNull(ProfileMapper.avatarUrl("col:pokemon:pikachu", "   "))
        assertNull(ProfileMapper.avatarUrl("col:BAD:pikachu", "https://api.example"))
    }

    @Test
    fun resolveDicebearAllowedAndRejectedStyles() {
        val url = ProfileMapper.avatarUrl("dicebear:lorelei:Luna", "https://api.example")
        assertEquals(
            "https://api.dicebear.com/9.x/lorelei/svg?seed=Luna&scale=70&backgroundColor=ff5a36,7b5bf5,19c3a6,f5b700,3b82f6,ec4899,22c55e,94a3b8",
            url,
        )
        assertTrue(ProfileMapper.avatarUrl("dicebear:bottts:Pixel-1", "")!!.contains("/bottts/svg?seed=Pixel-1"))
        assertNull(ProfileMapper.avatarUrl("dicebear:unknown-style:Luna", "https://api.example"))
        assertNull(ProfileMapper.avatarUrl("dicebear:lorelei:bad seed!", "https://api.example"))
    }

    @Test
    fun resolveHeroFamiliesAndRejectInvalid() {
        for (fam in listOf("heros", "vilains", "scifi", "fantasy")) {
            assertEquals("hero:$fam:Nova_1", ProfileMapper.avatarUrl("hero:$fam:Nova_1", ""))
        }
        assertNull(ProfileMapper.avatarUrl("hero:alien:Nova", ""))
        assertNull(ProfileMapper.avatarUrl("hero:heros:bad seed", ""))
        assertNull(ProfileMapper.avatarUrl(null, "https://api.example"))
        assertNull(ProfileMapper.avatarUrl("   ", "https://api.example"))
    }

    @Test
    fun toModelMapsFieldsAndDefaults() {
        val main = ProfileMapper.toModel(
            ProfileDto(id = "p1", name = "Alex", avatar = "hero:heros:Aegis", avatarColor = "#FF5A36", isKid = false, hasPin = true, isMainProfile = true, kidMaxAge = 10),
            "https://api.example",
        )
        assertEquals("hero:heros:Aegis", main.avatarUrl)
        assertTrue(main.isMain)
        assertTrue(main.hasPin)
        assertNull(main.kidMaxAge)

        val kid = ProfileMapper.toModel(
            ProfileDto(id = "p2", name = "Léo", avatar = "col:disney:stitch", avatarColor = "#7C5CFF", isKid = true, hasPin = false, isMainProfile = false, kidMaxAge = null),
            "https://api.example",
        )
        assertEquals("https://api.example/avatars/i/disney/stitch.webp", kid.avatarUrl)
        assertFalse(kid.isMain)
        assertEquals(12, kid.kidMaxAge)
    }
}
