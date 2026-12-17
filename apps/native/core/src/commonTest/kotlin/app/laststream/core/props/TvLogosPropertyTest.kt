package app.laststream.core.props

import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvLogos
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés de TvLogos (nettoyage, pastille déterministe, rétro-remplissage des logos). */
class TvLogosPropertyTest {
    private val sampleNames = listOf("TF1 HD", "2 - France 2 (auto)", "BFM TV", "Canal+", "Arte", "L'Équipe 21", "Pluto Ciné", "Custom 42")

    @Test
    fun badgeOfEstToujoursNonVideEtDeterministe() = runTest {
        checkAll(PROPS, Arb.string(0..40), Arb.int(0..999).orNull()) { name, num ->
            val ch = TvChannel(id = "ch:$name", name = name, num = num)
            val b1 = TvLogos.badgeOf(ch)
            val b2 = TvLogos.badgeOf(ch)
            assertEquals(b1, b2)
            assertTrue(b1.text.isNotEmpty() && b1.text.length <= 3, "initiales invalides : '${b1.text}'")
            assertTrue(b1.hue in 0..359, "teinte hors bornes : ${b1.hue}")
            assertEquals(if (num != null && num > 0) num.toString() else "", b1.num)
        }
    }

    @Test
    fun backfillLogosNePerdJamaisUnLogoValideEtEstIdempotent() = runTest {
        checkAll(PROPS, Arb.list(Arb.element(sampleNames), 0..12), Arb.list(Arb.boolean(), 12..12)) { names, flags ->
            val channels = names.mapIndexed { i, n ->
                val hasLogo = flags[i % flags.size]
                TvChannel(
                    id = "c:$i",
                    name = n,
                    logo = if (hasLogo) "https://cdn.test/$i.png" else null,
                )
            }
            val once = TvLogos.backfillLogos(channels)
            val twice = TvLogos.backfillLogos(once)
            assertEquals(once, twice)
            channels.zip(once).forEach { (before, after) ->
                if (TvLogos.isUrl(before.logo)) assertEquals(before.logo, after.logo)
            }
        }
    }
}
