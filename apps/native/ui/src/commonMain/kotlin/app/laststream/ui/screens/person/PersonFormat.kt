package app.laststream.ui.screens.person

import app.laststream.core.model.CreditDepartment
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonDetail
import app.laststream.core.model.TitleSummary

/** Une rangée de la filmographie : un département et ses titres, les plus populaires d'abord. */
data class CreditRow(val department: CreditDepartment, val titles: List<TitleSummary>)

/**
 * Rangées de la filmographie, dans l'ordre de [CreditDepartment] (rangées vides omises). Un titre n'apparaît qu'une fois
 * par rangée, à sa place la plus populaire.
 */
fun creditRows(credits: List<PersonCredit>): List<CreditRow> =
    CreditDepartment.entries.mapNotNull { department ->
        val titles = credits.filter { it.department == department }
            .sortedByDescending { it.popularity }
            .map { it.title }
            .distinctBy { it.type to it.id }
        if (titles.isEmpty()) null else CreditRow(department, titles)
    }

/** Libellé d'une rangée : Interprète, Réalisation, Scénario, Production, Équipe. */
fun rowLabel(department: CreditDepartment): String = when (department) {
    CreditDepartment.Acting -> tx("Interprète", "Acting")
    CreditDepartment.Directing -> tx("Réalisation", "Directing")
    CreditDepartment.Writing -> tx("Scénario", "Writing")
    CreditDepartment.Production -> tx("Production", "Production")
    CreditDepartment.Other -> tx("Équipe", "Crew")
}

/** Ligne de dates et de lieu : « Né le 18/12/1963 · mort le … · Paris ». Vide si rien n'est connu. */
fun lifeLine(person: PersonDetail): String = buildList {
    person.birthday?.let { add(tx("Né le ", "Born ") + dmy(it)) }
    person.deathday?.let { add(tx("mort le ", "died ") + dmy(it)) }
    person.placeOfBirth?.let { add(it) }
}.joinToString(" · ")

/** « 1963-12-18 » devient « 18/12/1963 » ; une date d'un autre format est rendue telle quelle. */
internal fun dmy(iso: String): String {
    val parts = iso.split('-')
    return if (parts.size == 3) "${parts[2]}/${parts[1]}/${parts[0]}" else iso
}
