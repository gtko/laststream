package app.laststream.ui.screens.detail

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.demo.DemoGraph
import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.i18n.Strings
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.FollowKind
import app.laststream.core.model.MediaType
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TitleRatings
import app.laststream.core.repo.WatchedRepository
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

/** Dépôt « vu » dont les écritures échouent : la fiche doit annuler l'affichage optimiste et prévenir. */
private class FailingWatched(private val inner: WatchedRepository = DemoWatchedRepository()) : WatchedRepository by inner {
    override suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?, watched: Boolean) = error("réseau")
    override suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean) = error("réseau")
}

private class TestGraph(base: DemoGraph, override val watched: WatchedRepository, override val follows: FollowRepository) : AppGraph by base

/** La fiche enrichie : Vu (film, épisode, saison, série), Suivre, notes MDBList et reprise, sur le graphe de démonstration. */
@OptIn(ExperimentalTestApi::class)
class DetailUserFlowTest {
    private fun ComposeUiTest.until(label: String = "", timeoutMs: Int = 6000, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < timeoutMs) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String) = onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.hasDescription(text: String) = onAllNodesWithContentDescription(text).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.show(graph: AppGraph, type: MediaType, id: String, ratings: RatingsSource? = null) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides FakeNavigator(), LocalRatingsSource provides ratings) {
                    DetailScreen(type, id)
                }
            }
        }
    }

    private fun graph(watched: WatchedRepository = DemoWatchedRepository(), follows: FollowRepository = DemoFollowRepository()) =
        TestGraph(DemoGraph(), watched, follows)

    private fun ComposeUiTest.openOverflowMenu() {
        until("overflow button") { hasDescription("Plus d’actions") }
        onAllNodesWithContentDescription("Plus d’actions").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(100)
    }

    @Test
    fun filmMarqueVuPuisNonVu() = runDesktopComposeUiTest(1280, 800) {
        val watched = DemoWatchedRepository()
        show(graph(watched), MediaType.Movie, "457")
        openOverflowMenu()
        until { hasText("Marquer comme vu") }
        onAllNodesWithText("Marquer comme vu").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until { runBlocking { watched.isWatched(MediaType.Movie, "457") } }
        openOverflowMenu()
        until { hasText("Vu") }
        onAllNodesWithText("Vu").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until { !runBlocking { watched.isWatched(MediaType.Movie, "457") } }
        openOverflowMenu()
        until { hasText("Marquer comme vu") }
    }

    @Test
    fun echecDEcritureAnnuleLAffichageEtPrevient() = runDesktopComposeUiTest(1280, 800) {
        show(graph(FailingWatched()), MediaType.Movie, "457")
        openOverflowMenu()
        until { hasText("Marquer comme vu") }
        onAllNodesWithText("Marquer comme vu").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until { hasText("Action impossible, réessaie.") }
        openOverflowMenu()
        until { hasText("Marquer comme vu") }
    }

    @Test
    fun suivreEtNePlusSuivre() = runDesktopComposeUiTest(1280, 800) {
        val follows = DemoFollowRepository()
        show(graph(follows = follows), MediaType.Movie, "457")
        openOverflowMenu()
        until { hasText("Suivre") }
        onAllNodesWithText("Suivre").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until { runBlocking { follows.isFollowing(FollowKind.Movie, "457") } }
        openOverflowMenu()
        until { hasText("Ne plus suivre") }
        onAllNodesWithText("Ne plus suivre").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until { !runBlocking { follows.isFollowing(FollowKind.Movie, "457") } }
        openOverflowMenu()
        until { hasText("Suivre") }
    }

    @Test
    fun serieMarqueEpisodeSaisonPuisSerie() = runDesktopComposeUiTest(1280, 900) {
        val watched = DemoWatchedRepository()
        show(graph(watched), MediaType.Series, "demo-s1")
        until { hasText("Marquer la saison vue") }
        onAllNodesWithText("1. Épisode 1", substring = true).onFirst().performSemanticsAction(SemanticsActions.OnLongClick)
        until("episode") { runBlocking { watched.isWatched(MediaType.Series, "demo-s1", EpisodeRef(1, 1)) } }
        onAllNodesWithText("Marquer la saison vue").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("saison") { hasText("Marquer la saison non vue") }
        assertTrue(runBlocking { (1..3).all { watched.isWatched(MediaType.Series, "demo-s1", EpisodeRef(1, it)) } })
        onAllNodesWithText("Marquer la série vue").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("serie") { hasText("Marquer la série non vue") }
        assertTrue(runBlocking { watched.isWatched(MediaType.Series, "demo-s1", EpisodeRef(1, 3)) })
        onAllNodesWithText("Marquer la série non vue").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("serie2") { hasText("Marquer la série vue") }
        assertFalse(runBlocking { watched.isWatched(MediaType.Series, "demo-s1", EpisodeRef(1, 2)) })
    }

    @Test
    fun notesAffichees() = runDesktopComposeUiTest(1280, 800) {
        val source = object : RatingsSource {
            override suspend fun ratings(type: MediaType, id: String) = TitleRatings(imdb = 8.7, rottenTomatoes = 91.0, metacritic = 73.0)
        }
        show(graph(), MediaType.Movie, "457", source)
        until { hasText("IMDb") }
        assertTrue(hasText("8,7") && hasText("91 %") && hasText("Metacritic"))
    }

    @Test
    fun sansNoteRienNEstAffiche() = runDesktopComposeUiTest(1280, 800) {
        show(graph(), MediaType.Movie, "457", object : RatingsSource {
            override suspend fun ratings(type: MediaType, id: String) = null
        })
        until { hasDescription("Plus d’actions") }
        assertFalse(hasText("IMDb"))
    }

    @Test
    fun reprendreAAfficheLaPositionDeReprise() = runDesktopComposeUiTest(1280, 800) {
        show(graph(), MediaType.Movie, "10378")
        until { onAllNodesWithText("Reprendre à", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(hasText("Reprendre à 4:00") || onAllNodesWithText("Reprendre à 4:00", substring = true).fetchSemanticsNodes().isNotEmpty())
    }
}
