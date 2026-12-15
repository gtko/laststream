package app.laststream.ui.screens.person

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CreditDepartment
import app.laststream.core.model.FollowKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.People
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.CaptureGraph
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Graphe de test : tout vient de [base], sauf les suivis. */
private class FollowGraph(base: AppGraph, override val follows: FollowRepository) : AppGraph by base

/** Source de test : une fiche fixe, après `failures` échecs réseau. */
private class FakePeople(private val failures: Int = 0) : People {
    var calls = 0
        private set

    override suspend fun person(id: Int): PersonDetail {
        calls++
        if (calls <= failures) throw IllegalStateException("réseau coupé")
        return bradPitt.copy(id = id)
    }
}

private val bradPitt = PersonDetail(
    id = 287,
    name = "Brad Pitt",
    biography = "Acteur américain. ".repeat(40),
    birthday = "1963-12-18",
    placeOfBirth = "Shawnee, Oklahoma",
    credits = listOf(
        PersonCredit(TitleSummary("550", MediaType.Movie, "Fight Club", 1999), CreditDepartment.Acting, character = "Tyler Durden", popularity = 42.0),
        PersonCredit(TitleSummary("680", MediaType.Movie, "Pulp Fiction", 1994), CreditDepartment.Directing, job = "Director", popularity = 10.0),
    ),
)

/** La page personne dans le shell de l'app, avec la source [people] et les suivis [follows]. */
@Composable
private fun PersonApp(people: People, follows: FollowRepository, id: Int) {
    CompositionLocalProvider(LocalPeople provides people) {
        App(Platform.AndroidTv, FollowGraph(CaptureGraph(null), follows), tvWidth = LsTvWidth.SMALL, initialRoute = Route.Person(id))
    }
}

/** La fiche personne (démo par défaut, puis sources de test) s'affiche dans le shell. */
@OptIn(ExperimentalTestApi::class)
class PersonScreenTest {
    @Test
    fun laFichePersonneAfficheSonIdentifiant() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        setContent { App(Platform.AndroidTv, CaptureGraph(null), tvWidth = LsTvWidth.SMALL, initialRoute = Route.Person(287)) }
        waitForIdle()
        onNodeWithText("Personne 287").fetchSemanticsNode()
    }

    @Test
    fun lesRangeesParDepartementEtLesTitresSontAffiches() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        setContent { PersonApp(FakePeople(), DemoFollowRepository(), 287) }
        waitForIdle()
        onNodeWithText("Brad Pitt").fetchSemanticsNode()
        onNodeWithText("Interprète").fetchSemanticsNode()
        onNodeWithText("Fight Club").fetchSemanticsNode()
    }

    @Test
    fun ficheEnEchecProposeDeReessayer() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        val people = FakePeople(failures = 1)
        setContent { PersonApp(people, DemoFollowRepository(), 287) }
        waitForIdle()
        onNodeWithText(PersonText.loadError).fetchSemanticsNode()
        onNodeWithText("Réessayer", ignoreCase = true).performClick()
        waitForIdle()
        onNodeWithText("Brad Pitt").fetchSemanticsNode()
        assertEquals(2, people.calls)
    }

    @Test
    fun suivreLaPersonneBasculeEtEnregistre() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        val follows = DemoFollowRepository()
        setContent { PersonApp(FakePeople(), follows, 287) }
        waitForIdle()
        onNodeWithText("Suivre", ignoreCase = true).performClick()
        waitForIdle()
        onNodeWithText("Ne plus suivre", ignoreCase = true).fetchSemanticsNode()
        assertTrue(runBlocking { follows.isFollowing(FollowKind.Person, "287") })
        onNodeWithText("Ne plus suivre", ignoreCase = true).performClick()
        waitForIdle()
        onNodeWithText("Suivre", ignoreCase = true).fetchSemanticsNode()
        assertFalse(runBlocking { follows.isFollowing(FollowKind.Person, "287") })
    }

    @Test
    fun laBiographieLongueSeReplieEtSeDeplie() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.fr
        setContent { PersonApp(FakePeople(), DemoFollowRepository(), 287) }
        waitForIdle()
        onNodeWithText("Lire la suite", ignoreCase = true).performClick()
        waitForIdle()
        onNodeWithText("Réduire", ignoreCase = true).fetchSemanticsNode()
    }

    @Test
    fun laDemoFournitUneFicheSansReseau() = runBlocking {
        val person = DemoPeople.person(7)
        assertEquals("Personne 7", person.name)
        assertTrue(person.credits.isNotEmpty())
    }
}
