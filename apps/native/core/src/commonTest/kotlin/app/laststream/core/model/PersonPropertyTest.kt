package app.laststream.core.model

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Propriétés des modèles de fiche personne : une copie est égale à l'original et les crédits gardent leur contenu. */
@OptIn(io.kotest.common.ExperimentalKotest::class)
class PersonPropertyTest {
    private val config = PropTestConfig(seed = 20260101L, iterations = 200)

    private val credit: Arb<PersonCredit> = arbitrary { rs ->
        PersonCredit(
            title = TitleSummary(id = rs.random.nextInt(0, 10_000).toString(), type = MediaType.Movie, title = "t"),
            department = CreditDepartment.entries[rs.random.nextInt(CreditDepartment.entries.size)],
            popularity = rs.random.nextInt(0, 100).toDouble(),
        )
    }

    @Test
    fun uneCopieDUnCreditEtDUneFicheResteEgale() = runTest {
        checkAll(config, credit) { c ->
            assertEquals(c, c.copy())
            val person = PersonDetail(id = 1, name = "n", credits = listOf(c))
            assertEquals(listOf(c), person.copy().credits)
            assertEquals(c.department, person.credits.single().department)
        }
    }
}
