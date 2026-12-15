package app.laststream.ui.screens.person

import app.laststream.core.model.CreditDepartment
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.People

/** Démo locale, sans réseau : une fiche fictive (nom selon l'identifiant) avec quelques crédits. */
internal object DemoPeople : People {
    override suspend fun person(id: Int): PersonDetail = PersonDetail(
        id = id,
        name = "Personne $id",
        biography = tx("Données de démonstration : la source TMDB n’est pas branchée.", "Demo data: the TMDB source is not connected."),
        birthday = "1963-12-18",
        placeOfBirth = "Paris",
        credits = listOf(
            PersonCredit(TitleSummary("603", MediaType.Movie, "Matrix", 1999), CreditDepartment.Acting, character = "Neo", popularity = 90.0),
            PersonCredit(TitleSummary("1396", MediaType.Series, "Breaking Bad", 2008), CreditDepartment.Acting, character = "Walter", popularity = 80.0),
            PersonCredit(TitleSummary("680", MediaType.Movie, "Pulp Fiction", 1994), CreditDepartment.Directing, job = "Director", popularity = 70.0),
        ),
    )
}
