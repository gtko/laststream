package app.laststream.ui.screens.person

import app.laststream.core.i18n.Strings
import app.laststream.core.model.CreditDepartment
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonDetail
import app.laststream.core.model.TitleSummary
import kotlin.test.Test
import kotlin.test.assertEquals

/** Logique pure de la fiche personne : rangées de filmographie, libellés et ligne de dates. */
class PersonFormatTest {
    private fun credit(id: String, department: CreditDepartment, popularity: Double) =
        PersonCredit(TitleSummary(id, MediaType.Movie, "Titre $id", 2000), department, popularity = popularity)

    /** Exécute `block` dans la langue donnée, puis rétablit la langue précédente. */
    private inline fun inLang(strings: app.laststream.core.i18n.UiStrings, block: () -> Unit) {
        val before = Strings.current
        Strings.current = strings
        try {
            block()
        } finally {
            Strings.current = before
        }
    }

    @Test
    fun rangeesTrieesParPopulariteSansDoublonNiRangeVide() {
        val rows = creditRows(
            listOf(
                credit("1", CreditDepartment.Acting, 1.0),
                credit("2", CreditDepartment.Acting, 5.0),
                credit("2", CreditDepartment.Acting, 5.0),
                credit("3", CreditDepartment.Directing, 2.0),
            ),
        )
        assertEquals(listOf(CreditDepartment.Acting, CreditDepartment.Directing), rows.map { it.department })
        assertEquals(listOf("2", "1"), rows[0].titles.map { it.id })
        assertEquals(listOf("3"), rows[1].titles.map { it.id })
    }

    @Test
    fun rangeesDansTordreDuDepartement() {
        val rows = creditRows(
            listOf(
                credit("9", CreditDepartment.Other, 1.0),
                credit("8", CreditDepartment.Production, 1.0),
                credit("7", CreditDepartment.Writing, 1.0),
            ),
        )
        assertEquals(listOf(CreditDepartment.Writing, CreditDepartment.Production, CreditDepartment.Other), rows.map { it.department })
        assertEquals(emptyList(), creditRows(emptyList()))
    }

    @Test
    fun libellesDesRangeesFrancaisEtAnglais() {
        inLang(Strings.fr) {
            assertEquals(listOf("Interprète", "Réalisation", "Scénario", "Production", "Équipe"), CreditDepartment.entries.map { rowLabel(it) })
        }
        inLang(Strings.en) {
            assertEquals(listOf("Acting", "Directing", "Writing", "Production", "Crew"), CreditDepartment.entries.map { rowLabel(it) })
        }
    }

    @Test
    fun ligneDeDatesEnFrancais() {
        inLang(Strings.fr) {
            val person = PersonDetail(1, "Nom", birthday = "1963-12-18", deathday = "2020-02-01", placeOfBirth = "Paris")
            assertEquals("Né le 18/12/1963 · mort le 01/02/2020 · Paris", lifeLine(person))
            assertEquals("", lifeLine(PersonDetail(1, "Nom")))
            assertEquals("Date inconnue", dmy("Date inconnue"))
        }
    }

    @Test
    fun ligneDeDatesEnAnglais() {
        inLang(Strings.en) {
            val person = PersonDetail(1, "Name", birthday = "1963-12-18", deathday = "2020-02-01")
            assertEquals("Born 18/12/1963 · died 01/02/2020", lifeLine(person))
        }
    }
}
