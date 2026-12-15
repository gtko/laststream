package app.laststream.core.i18n

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame
import kotlin.test.assertTrue

/** Propriétés du choix de langue et des modèles paramétrés (graine fixe). */
@OptIn(io.kotest.common.ExperimentalKotest::class)
class StringsPropertyTest {
    private val config = PropTestConfig(seed = 20260102L, iterations = 300)

    @Test
    fun langueToujoursUnCatalogueConnuEtInsensibleALaCasse() = runTest {
        checkAll(config, Arb.string(0..8)) { tag ->
            val r = Strings.forLanguage(tag)
            assertTrue(r === Strings.fr || r === Strings.en)
            assertSame(r, Strings.forLanguage(tag.uppercase()))
            assertSame(r, Strings.forLanguage(tag.lowercase()))
        }
        checkAll(config, Arb.string(0..4)) { suffix ->
            assertSame(Strings.en, Strings.forLanguage("en$suffix"))
            assertSame(Strings.en, Strings.forLanguage("EN-$suffix"))
        }
    }

    @Test
    fun profilVideOuBlancRetombeSurLeSysteme() = runTest {
        checkAll(config, Arb.string(0..6)) { sys ->
            assertSame(Strings.forLanguage(sys), Strings.resolve(null, sys))
            assertSame(Strings.forLanguage(sys), Strings.resolve("  ", sys))
            assertSame(Strings.en, Strings.resolve("en", sys))
            assertSame(Strings.fr, Strings.resolve("fr", sys))
        }
    }

    @Test
    fun modelesContiennentLeNombreSansAccolade() = runTest {
        checkAll(config, Arb.int(0..100_000)) { n ->
            for (s in listOf(Strings.fr, Strings.en)) {
                for (text in listOf(s.seasonNumber(n), s.episodeNumber(n), s.minutes(n), s.seasonCount(n))) {
                    assertTrue(text.contains(n.toString()), text)
                    assertTrue(!text.contains('{') && !text.contains('}'), text)
                }
            }
        }
    }

    @Test
    fun statutInconnuRendUneValeurBruteEtVideRienDuTout() = runTest {
        val known = setOf("Released", "Returning Series", "Ended", "Canceled", "In Production", "Post Production", "Planned", "Rumored")
        checkAll(config, Arb.string(1..12)) { raw ->
            for (s in listOf(Strings.fr, Strings.en)) {
                val out = s.status(raw)
                if (raw !in known) assertEquals(raw, out) else assertTrue(out != null)
            }
        }
    }
}
