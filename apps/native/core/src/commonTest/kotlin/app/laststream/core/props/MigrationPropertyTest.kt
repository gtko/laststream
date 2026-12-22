package app.laststream.core.props

import app.laststream.core.model.MediaType
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationEntry
import app.laststream.core.model.MigrationNote
import app.laststream.core.model.MigrationProblem
import app.laststream.core.model.MigrationReaders
import app.laststream.core.model.MigrationRef
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.SimklReader
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.of
import io.kotest.property.arbitrary.set
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.stringPattern
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés de l'import : identifiants, choix des catégories, lecture qui ne lève jamais. */
class MigrationPropertyTest {
    private val categories = Arb.set(Arb.element(MigrationCategory.entries), 0..MigrationCategory.entries.size)
    private val entry = arbitrary {
        MigrationEntry(
            title = Arb.stringPattern("[a-c]{1,2}").bind(),
            ref = MigrationRef(tmdb = Arb.long(1L..5L).bind()),
            type = Arb.element(MediaType.entries).bind(),
            category = Arb.element(MigrationCategory.entries).bind(),
            skip = Arb.of(null, null, MigrationProblem.NoIdentifier).bind(),
        )
    }

    @Test
    fun identifiantRelu() = runTest {
        checkAll(PROPS, Arb.long(1L..999_999_999L), Arb.int(1..30), Arb.int(1..30)) { n, season, episode ->
            assertEquals(MigrationRef(imdb = "tt$n"), MigrationRef.ofMediaId("tt$n"))
            assertEquals(MigrationRef(imdb = "tt$n"), MigrationRef.ofMediaId("tt$n:$season:$episode"))
            assertEquals(MigrationRef(tmdb = n), MigrationRef.ofMediaId("tmdb:$n"))
            assertEquals(MigrationRef(tvdb = n), MigrationRef.ofMediaId("tvdb:$n"))
            assertTrue(!MigrationRef.ofMediaId("kitsu:$n").known)
        }
    }

    @Test
    fun seulesLesCategoriesChoisiesDansLOrdreDEcriture() = runTest {
        checkAll(PROPS, Arb.list(entry, 0..12), categories) { entries, chosen ->
            val bundle = MigrationBundle(MigrationSource.Stremio, entries)
            val usable = bundle.usable(chosen)
            assertTrue(usable.all { it.category in chosen && it.skip == null })
            assertEquals(usable.sortedBy { it.category }, usable)
            assertEquals(entries.filter { it.skip == null && it.category in chosen }.toSet(), usable.toSet())
            assertEquals(usable.size, chosen.sumOf { bundle.counts[it] ?: 0 })
        }
    }

    @Test
    fun unFichierQuelconqueNeLeveJamais() = runTest {
        checkAll(PROPS, Arb.string(0..60), Arb.element(MigrationSource.entries)) { raw, source ->
            val bundle = MigrationReaders.parse(source, raw)
            assertEquals(bundle.entries.isEmpty(), bundle.note != null)
            if (raw.isBlank()) assertEquals(MigrationNote.Empty, bundle.note)
        }
    }

    @Test
    fun csvReluAvecGuillemetsEtSeparateurs() = runTest {
        checkAll(PROPS, Arb.list(Arb.stringPattern("[a-z,;\"]{1,6}"), 1..5)) { cells ->
            val line = cells.joinToString(",") { "\"" + it.replace("\"", "\"\"") + "\"" }
            assertEquals(listOf(listOf("a", "b"), cells), SimklReader.csvRows("a,b\n$line"))
        }
    }
}
