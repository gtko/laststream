package app.laststream.core.model

/** Département d'un crédit, comme les rangées de la fiche web : interprète, réalisation, scénario, production, équipe. */
enum class CreditDepartment { Acting, Directing, Writing, Production, Other }

/** Un crédit d'une personne : un titre (film ou série) et son rôle. `popularity` : popularité TMDB, pour trier. */
data class PersonCredit(
    val title: TitleSummary,
    val department: CreditDepartment,
    val character: String? = null,
    val job: String? = null,
    val popularity: Double = 0.0,
)

/** Fiche d'une personne (TMDB) : identité, dates de vie, lieu de naissance, biographie et crédits. */
data class PersonDetail(
    val id: Int,
    val name: String,
    val biography: String = "",
    val birthday: String? = null,
    val deathday: String? = null,
    val placeOfBirth: String? = null,
    val photoUrl: String? = null,
    val credits: List<PersonCredit> = emptyList(),
)
