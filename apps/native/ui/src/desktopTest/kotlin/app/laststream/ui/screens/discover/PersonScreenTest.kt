package app.laststream.ui.screens.discover

import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonPage
import app.laststream.core.model.TitleSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Logique pure de la fiche personnalité : rôles, rangées, filtres et tri de la filmographie complète. */
class PersonScreenTest {

    private fun summary(id: String, type: MediaType = MediaType.Movie, rating: Double? = 7.5, poster: String? = "https://img/$id.jpg") =
        TitleSummary(id = id, type = type, title = "Titre $id", year = 2020, posterUrl = poster, rating = rating)

    private fun credit(
        id: String,
        type: MediaType = MediaType.Movie,
        date: String = "2020-01-01",
        roles: List<String> = listOf("Acteur"),
        character: String? = "Héros",
        popularity: Double = 10.0,
        votes: Int = 100,
        rating: Double? = 7.5,
    ) = PersonCredit(
        title = summary(id, type, rating),
        year = date.take(4).toIntOrNull(),
        date = date,
        roles = roles,
        character = character,
        popularity = popularity,
        votes = votes,
    )

    @Test
    fun rolesCombineDepartementEtSeuilsFilmographie() {
        val fr = ExploreText.of(Strings.fr)
        val page = PersonPage(
            id = "287",
            name = "Brad Pitt",
            department = "Acting",
            gender = 2,
            filmography = listOf(
                credit("1", roles = listOf("Acteur", "Production")),
                credit("2", roles = listOf("Production")),
                credit("3", roles = listOf("Réalisateur")),
                credit("4", roles = listOf("Scénario")),
            ),
        )
        assertEquals("Acteur · Réalisateur · Producteur", personRoles(page, fr))

        val female = page.copy(gender = 1)
        assertEquals("Actrice · Réalisatrice · Productrice", personRoles(female, fr))
    }

    @Test
    fun filmoFilterChipsNIncluentQueLesRolesPresents() {
        val credits = listOf(
            credit("1", roles = listOf("Acteur")),
            credit("2", roles = listOf("Production")),
        )
        val frChips = filmoFilterChips(credits, en = false).map { it.first }
        assertEquals(listOf("all", "movie", "tv", "Acteur", "Production"), frChips)

        val enLabels = filmoFilterChips(credits, en = true).map { it.second }
        assertEquals(listOf("All", "Movies", "Shows", "Actor", "Production"), enLabels)
    }

    @Test
    fun filterAndSortFilmographyRespecteFiltresEtTris() {
        val credits = listOf(
            credit("old", date = "2010-05-01", popularity = 50.0, votes = 200, rating = 8.4),
            credit("upcoming", date = "", popularity = 5.0, votes = 2, rating = 9.9),
            credit("show", type = MediaType.Series, date = "2023-03-01", roles = listOf("Réalisateur"), character = null, popularity = 20.0, votes = 120, rating = 7.8),
        )
        assertEquals(listOf("upcoming", "show", "old"), filterAndSortFilmography(credits, "all", FilmoSort.Recent).map { it.title.id })
        assertEquals(listOf("old", "show", "upcoming"), filterAndSortFilmography(credits, "all", FilmoSort.Popular).map { it.title.id })
        // « upcoming » a moins de 10 votes : classé après les titres notés avec >= 10 votes.
        assertEquals(listOf("old", "show", "upcoming"), filterAndSortFilmography(credits, "all", FilmoSort.Rating).map { it.title.id })
        assertEquals(listOf("show"), filterAndSortFilmography(credits, "tv", FilmoSort.Recent).map { it.title.id })
        assertEquals(listOf("show"), filterAndSortFilmography(credits, "Réalisateur", FilmoSort.Recent).map { it.title.id })
    }

    @Test
    fun creditRoleLabelPreferePersonnagePourActeur() {
        assertEquals("Tyler Durden", creditRoleLabel(credit("1", roles = listOf("Acteur", "Production"), character = "Tyler Durden")))
        assertEquals("Réalisateur, Scénario", creditRoleLabel(credit("2", roles = listOf("Réalisateur", "Scénario", "Production"), character = null)))
    }

    @Test
    fun personRowsInclutFilmsSeriesEtEquipe() {
        val fr = ExploreText.of(Strings.fr)
        val credits = (1..8).map { i ->
            credit(
                id = "m$i",
                type = if (i == 8) MediaType.Series else MediaType.Movie,
                roles = when (i) {
                    1 -> listOf("Acteur", "Scénario")
                    2 -> listOf("Acteur", "Production")
                    else -> listOf("Acteur")
                },
                popularity = i.toDouble(),
            )
        }
        val page = PersonPage(
            id = "287",
            name = "Brad Pitt",
            popular = credits.take(4).map { it.title },
            recent = credits.take(4).map { it.title },
            best = credits.take(4).map { it.title },
            directed = listOf(summary("dir1")),
            filmography = credits,
        )
        val ids = personRows(page, fr).map { it.id }
        assertTrue(ids.containsAll(listOf("popular", "recent", "films", "series", "best", "directed", "writing", "production")))
    }
}
