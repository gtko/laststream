package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TvLogosTest {
    private fun ch(
        id: String,
        name: String,
        logo: String? = null,
        num: Int? = null,
        epgId: String = id,
    ) = TvChannel(id = id, name = name, logo = logo, num = num, epgId = epgId)

    @Test
    fun cleanNameStripsNoiseBracketsAndLeadingNumber() {
        assertEquals("france 2", TvLogos.cleanName("2 - France 2 HD (auto)"))
        assertEquals("tf1", TvLogos.cleanName("TF1 [FHD] Direct"))
        assertEquals("m6", TvLogos.cleanName("6. M6 (standard) 4K"))
    }

    @Test
    fun logoKeyMapsTntAndAliases() {
        assertEquals("n2", TvLogos.logoKey("France 2 HD"))
        assertEquals("n4", TvLogos.logoKey("Canal+"))
        assertEquals("n4", TvLogos.logoKey("Canal"))
        assertEquals("n15", TvLogos.logoKey("BFM"))
        assertEquals("n27", TvLogos.logoKey("franceinfo TV"))
        assertEquals("kcustomtv", TvLogos.logoKey("Custom TV HD"))
    }

    @Test
    fun buildLogoIndexPrefersHttpsAndBackfillsMissingLogos() {
        val catalog = listOf(
            ch("iptv:f2", "France 2", logo = "http://cdn.test/f2.png", num = 2),
            ch("freetv:f2", "France 2 HD", logo = "https://cdn.test/f2-secure.png"),
            ch("box:f2", "2 - France 2 (auto)", logo = null, num = 2, epgId = "box:2"),
            ch("box:bfm", "BFM", logo = null, num = 15, epgId = "BFMTV.fr"),
            ch("iptv:bfm", "BFM TV", logo = "https://cdn.test/bfm.png", epgId = "BFMTV.fr"),
            ch("box:unknown", "Ma Chaine Locale", logo = null),
        )
        val backfilled = TvLogos.backfillLogos(catalog).associateBy { it.id }
        assertEquals("https://cdn.test/f2-secure.png", backfilled.getValue("box:f2").logo)
        assertEquals("https://cdn.test/bfm.png", backfilled.getValue("box:bfm").logo)
        assertNull(backfilled.getValue("box:unknown").logo)
    }

    @Test
    fun findLogoMatchesByTntNumberFallback() {
        val idx = TvLogos.buildLogoIndex(listOf(ch("tf1", "TF1", logo = "https://cdn.test/tf1.png", num = 1)))
        val boxChannel = ch("box:1", "FR TF1 Direct", logo = null, num = 1, epgId = "unknown")
        assertEquals("https://cdn.test/tf1.png", TvLogos.findLogo(boxChannel, idx))
    }

    @Test
    fun initialsAndBadgeAreDeterministicAndNeverBlank() {
        assertEquals("F2", TvLogos.initials("France 2"))
        assertEquals("RD", TvLogos.initials("RMC Découverte"))
        assertEquals("TF1", TvLogos.initials("TF1"))
        assertEquals("F10", TvLogos.initials("FAST Sport 10"))
        assertEquals("?", TvLogos.initials("   "))

        val b1 = TvLogos.badgeOf(ch("a", "France 2 HD", num = 2))
        val b2 = TvLogos.badgeOf(ch("b", "France 2 (auto)", num = 2))
        val b3 = TvLogos.badgeOf(ch("c", "Arte", num = 7))
        assertEquals(b1.hue, b2.hue)
        assertEquals("F2", b1.text)
        assertEquals("2", b1.num)
        assertTrue(b1.hue in 0..359)
        assertNotEquals(b1.hue, b3.hue)
    }
}
