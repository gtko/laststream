package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CollectionsCoverTest {

    @Test
    fun serviceCoverBySlugResolvesKnownBrandCovers() {
        val netflix = Collections.serviceCoverBySlug("netflix")
        assertNotNull(netflix)
        assertTrue(netflix.startsWith("https://"))

        assertNotNull(Collections.serviceCoverBySlug("PRIME-VIDEO"))
        assertNotNull(Collections.serviceCoverBySlug("disney-plus"))
        assertNotNull(Collections.serviceCoverBySlug("max"))
        assertNotNull(Collections.serviceCoverBySlug("apple-tv-plus"))
        assertNotNull(Collections.serviceCoverBySlug("paramount-plus"))
        assertNotNull(Collections.serviceCoverBySlug("crunchyroll"))
        assertNotNull(Collections.serviceCoverBySlug("mubi"))
        assertNotNull(Collections.serviceCoverBySlug("pluto-tv"))

        assertNull(Collections.serviceCoverBySlug("canal-plus"))
        assertNull(Collections.serviceCoverBySlug("unknown-service"))
    }
}
