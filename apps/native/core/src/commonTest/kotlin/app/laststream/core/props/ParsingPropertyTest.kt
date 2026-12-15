package app.laststream.core.props

import app.laststream.core.api.bool
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.model.StreamSource
import app.laststream.core.sources.StreamMapper
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés du parsing de l'API (JsonExt) et des sources (StreamMapper). */
class ParsingPropertyTest {
    private val source = arbitrary {
        StreamSource(
            id = "s${Arb.int(0..50).bind()}",
            label = Arb.string(0..12).bind(),
            url = "https://cdn.test/${Arb.int(0..20).bind()}",
            origin = "o",
            score = Arb.numericDouble(-100.0, 1000.0).bind(),
        )
    }

    @Test
    fun jsonExtRelitCeQuiEstEcrit() = runTest {
        checkAll(PROPS, Arb.string(0..20), Arb.long(), Arb.boolean(), Arb.numericDouble(-1e9, 1e9)) { s, l, b, d ->
            val o = buildJsonObject { put("s", s); put("l", l); put("b", b); put("d", d) }
            assertEquals(s.takeIf { it.isNotBlank() }, o.str("s")) // texte vide ou blanc : absent
            assertEquals(l, o.long("l"))
            assertEquals(b, o.bool("b"))
            assertEquals(d, o.num("d"))
            // Un type inattendu donne null, jamais une exception ni une conversion silencieuse.
            assertNull(o.bool("s").takeIf { s != "true" && s != "false" })
            assertNull(o.num("s"))
            assertNull(o.str("absent"))
        }
    }

    @Test
    fun listesToleranteAuxElementsInvalides() = runTest {
        checkAll(PROPS, Arb.list(Arb.string(0..6).orNull(), 0..8)) { items ->
            val o = JsonObject(mapOf("a" to JsonArray(items.map { if (it == null) JsonObject(emptyMap()) else JsonPrimitive(it) })))
            assertEquals(items.filterNotNull().filter { it.isNotBlank() }, o.strings("a"))
            assertEquals(items.count { it == null }, o.objects("a").size)
        }
    }

    @Test
    fun triParScoreDecroissantSansPerte() = runTest {
        checkAll(PROPS, Arb.list(source, 0..15)) { list ->
            val sorted = StreamMapper.sort(list)
            assertEquals(list.sortedBy { it.hashCode() }, sorted.sortedBy { it.hashCode() })
            assertTrue(sorted.zipWithNext().all { (a, b) -> a.score >= b.score })
        }
    }

    @Test
    fun fusionSansDoublonDeLien() = runTest {
        checkAll(PROPS, Arb.list(source, 0..10), Arb.list(source, 0..10)) { a, b ->
            val merged = StreamMapper.merge(a, b)
            assertEquals(merged.map { it.url }.distinct(), merged.map { it.url })
            assertEquals((a + b).map { it.url }.toSet(), merged.map { it.url }.toSet())
        }
    }

    @Test
    fun resolutionLueOuAbsente() = runTest {
        checkAll(PROPS, Arb.string(0..30)) { text ->
            assertTrue(StreamMapper.resolutionOf(text) in setOf(null, "2160p", "1440p", "1080p", "720p", "480p"))
            // La plus haute qualité annoncée l'emporte, où qu'elle soit dans le libellé.
            assertEquals("2160p", StreamMapper.resolutionOf("$text 2160p"))
        }
    }
}
