package app.laststream.core.sources

import app.laststream.core.model.StreamSource
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.double
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Propriétés du classement et de la fusion des sources (graine fixe : exécution déterministe). */
@OptIn(io.kotest.common.ExperimentalKotest::class)
class StreamMapperPropertyTest {
    private val config = PropTestConfig(seed = 20260101L, iterations = 300)

    private val source: Arb<StreamSource> = arbitrary { rs ->
        val n = rs.random.nextInt(0, 12)
        StreamSource(
            id = "s${rs.random.nextInt(0, 1000)}",
            label = "l",
            url = "https://h.example/$n",
            origin = "o",
            // Scores entiers : évite les NaN/±0, l'égalité de score reste fréquente (ordre stable testé).
            score = rs.random.nextInt(-3, 4).toDouble(),
        )
    }
    private val sources: Arb<List<StreamSource>> = Arb.list(source, 0..20)

    @Test
    fun triIdempotentEtDecroissant() = runTest {
        checkAll(config, sources) { list ->
            val once = StreamMapper.sort(list)
            assertEquals(once, StreamMapper.sort(once))
            assertEquals(list.size, once.size)
            assertTrue(once.zipWithNext().all { (a, b) -> a.score >= b.score })
        }
    }

    @Test
    fun triStableAScoreEgal() = runTest {
        checkAll(config, sources) { list ->
            val sorted = StreamMapper.sort(list)
            // À score égal, l'ordre d'origine est conservé (tri stable).
            for (score in sorted.map { it.score }.distinct()) {
                assertEquals(list.filter { it.score == score }, sorted.filter { it.score == score })
            }
        }
    }

    @Test
    fun fusionSansDoublonDUrlEtTriee() = runTest {
        checkAll(config, sources, sources) { a, b ->
            val merged = StreamMapper.merge(a, b)
            assertEquals(merged.size, merged.map { it.url }.toSet().size)
            assertEquals((a + b).map { it.url }.toSet(), merged.map { it.url }.toSet())
            assertTrue(merged.zipWithNext().all { (x, y) -> x.score >= y.score })
            // Fusionner avec soi-même ne change rien (idempotence).
            assertEquals(merged, StreamMapper.merge(merged, merged))
        }
    }

    @Test
    fun resolutionBorneeEtInsensibleALaCasse() = runTest {
        val known = setOf("2160p", "1440p", "1080p", "720p", "480p")
        checkAll(config, Arb.string(0..40)) { text ->
            val r = StreamMapper.resolutionOf(text)
            assertTrue(r == null || r in known)
            assertEquals(r, StreamMapper.resolutionOf(text.uppercase()))
        }
        checkAll(config, Arb.int(0..3)) { i ->
            val (token, expected) = listOf("2160p" to "2160p", "1080p" to "1080p", "720P" to "720p", "480" to "480p")[i]
            assertEquals(expected, StreamMapper.resolutionOf("Film.2020.$token.x264"))
        }
    }

    @Test
    fun scoreDeSourceFinisAvecArbDouble() = runTest {
        checkAll(config, Arb.double(-1e6, 1e6)) { score ->
            val s = StreamSource("i", "l", "https://x.example/a", "o", score = score)
            assertEquals(listOf(s), StreamMapper.sort(listOf(s)))
        }
    }
}
