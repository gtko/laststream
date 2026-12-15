package app.laststream.core.props

import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonRefs
import app.laststream.core.model.AddonVideo
import io.kotest.property.Arb
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.stringPattern
import io.kotest.property.checkAll
import io.kotest.property.forAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés des identifiants de carte et des saisons des titres d'extension. */
class AddonFichePropertyTest {
    @Test
    fun identifiantDeCarteAllerRetour() = runTest {
        checkAll(PROPS, Arb.stringPattern("https://[a-z]{1,8}\\.[a-z]{2}(/[a-z0-9~:%]{0,8})?"), Arb.stringPattern("[a-z]{1,8}"), Arb.stringPattern("[a-z0-9:._-]{1,12}")) { base, type, id ->
            val ref = AddonRef(base, type, id)
            val encoded = AddonRefs.encode(ref)!!
            assertTrue(AddonRefs.isAddon(encoded))
            assertEquals(ref, AddonRefs.decode(encoded))
        }
    }

    @Test
    fun decoderNeLevePasEtNeConfondPasUnIdTmdb() = runTest {
        forAll(PROPS, Arb.string(0..30)) { s -> AddonRefs.decode(s).let { it == null || AddonRefs.isAddon(s) } }
        forAll(PROPS, Arb.int(1..9_999_999)) { n -> AddonRefs.decode(n.toString()) == null }
    }

    @Test
    fun saisonsGardentChaqueVideoUneFoisEtDansLOrdre() = runTest {
        val videos = Arb.list(Arb.int(0..4).orNull(), 0..20)
        checkAll(PROPS, videos, Arb.list(Arb.int(1..30).orNull(), 0..20)) { seasons, episodes ->
            val list = seasons.mapIndexed { i, s -> AddonVideo("v$i", season = s, episode = episodes.getOrNull(i)) }
            val grouped = AddonRefs.seasons(list)
            assertEquals(list.map { it.id }.sorted(), grouped.flatMap { g -> g.second.map { it.id } }.sorted())
            val keys = grouped.map { it.first }
            assertEquals(keys.filter { it != 0 }.sorted() + keys.filter { it == 0 }, keys)
            grouped.forEach { (_, vs) -> assertEquals(vs.map { it.episode ?: Int.MAX_VALUE }.sorted(), vs.map { it.episode ?: Int.MAX_VALUE }) }
        }
    }
}
