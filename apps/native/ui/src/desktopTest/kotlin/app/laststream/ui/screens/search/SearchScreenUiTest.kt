package app.laststream.ui.screens.search

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.shell.CatalogCache
import app.laststream.ui.shell.LocalCatalogCache
import kotlin.test.Test
import kotlin.test.assertTrue

private class SearchTestGraph(
    base: DemoGraph = DemoGraph(),
    private val searchResults: List<TitleSummary> = emptyList(),
    private val discoverPages: Map<Int, List<TitleSummary>> = emptyMap(),
    private val customServices: List<StreamingService> = listOf(
        StreamingService("netflix", "Netflix", "#E50914", false, listOf(8)),
        StreamingService("disney-plus", "Disney+", "#113CCF", false, listOf(337)),
    ),
) : AppGraph by base {
    override val catalog: CatalogRepository = object : CatalogRepository by base.catalog {
        override suspend fun search(query: String): List<TitleSummary> =
            if (searchResults.isNotEmpty()) searchResults else base.catalog.search(query)
    }
    override val discovery: DiscoveryRepository = object : DiscoveryRepository by base.discovery {
        override suspend fun services(): List<StreamingService> = customServices
        override suspend fun discover(query: DiscoverQuery, page: Int): List<TitleSummary> =
            discoverPages[page] ?: base.discovery.discover(query, page)
    }
}

@OptIn(ExperimentalTestApi::class)
class SearchScreenUiTest {
    private fun ComposeUiTest.until(label: String = "", timeoutMs: Int = 6000, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < timeoutMs) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String, substring: Boolean = false) =
        onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.showSearch(
        graph: AppGraph = SearchTestGraph(),
        nav: FakeNavigator = FakeNavigator(),
        device: LsDevice = LsDevice.Desktop,
        lang: String = "fr",
    ) {
        Strings.current = Strings.forLanguage(lang)
        mainClock.autoAdvance = false
        setContent {
            LsTheme(device) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalNavigator provides nav,
                    LocalCatalogCache provides CatalogCache(),
                ) {
                    SearchScreen()
                }
            }
        }
    }

    @Test
    fun explorationVideHumeursStudiosEtCollections() = runDesktopComposeUiTest(1280, 800) {
        val nav = FakeNavigator()
        val page1 = listOf(TitleSummary("m1", MediaType.Movie, "Thriller Alpha", year = 2023, rating = 8.1))
        val page2 = listOf(TitleSummary("m2", MediaType.Movie, "Thriller Beta", year = 2022, rating = 7.8))
        showSearch(graph = SearchTestGraph(discoverPages = mapOf(1 to page1, 2 to page2)), nav = nav)

        until("explore") { hasText("Explorer par humeur") }
        assertTrue(hasText("Explorer par studio"))
        assertTrue(hasText("Collections"))

        // Cliquer une humeur lance une découverte filtrée + pagination « Charger plus »
        onAllNodesWithText("Frissons").onFirst().performClick()
        until("discover results") { hasText("Thriller Alpha") }
        onAllNodesWithText("Charger plus").onFirst().performClick()
        until("page 2") { hasText("Thriller Beta") }

        // Réinitialiser ramène à l'exploration vide
        onAllNodesWithText("Réinitialiser").onFirst().performClick()
        until("back idle") { hasText("Explorer par studio") }

        // Cliquer un studio lance la recherche et affiche les collections correspondantes
        onAllNodesWithText("Disney").onFirst().performClick()
        until("studio results") { hasText("Résultats", substring = true) || hasText("Aucun résultat", substring = true) }
    }

    @Test
    fun filtresAvancesEtPaginationClient() = runDesktopComposeUiTest(1280, 800) {
        val many = (1..24).map { i ->
            TitleSummary("f$i", if (i % 2 == 0) MediaType.Series else MediaType.Movie, "Disney Film $i", year = 2020, rating = 8.0)
        }
        showSearch(graph = SearchTestGraph(searchResults = many))
        until("filters") { hasText("Filtres") }

        // Déplier les filtres avancés : Genre, Décennie, Note min, Service, Tri
        onAllNodesWithText("Filtres").onFirst().performClick()
        until("advanced") { hasText("Décennie") && hasText("Note min") && hasText("Service") }
        onAllNodesWithText("Films").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Note").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Action").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Années 2020").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("7+ ★").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Netflix").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Réinitialiser").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Filtres").onFirst().performClick()
        until("reset") { hasText("Explorer par studio") }

        // Cliquer un studio avec 24 résultats -> pagination client « Charger plus »
        onAllNodesWithText("Disney").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("first page") { hasText("Disney Film 1") }
        onAllNodes(hasScrollToIndexAction()).onFirst().performSemanticsAction(SemanticsActions.ScrollToIndex) { it(20) }
        until("more visible") { hasText("Charger plus") }
        onAllNodesWithText("Charger plus").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(100)
        onAllNodes(hasScrollToIndexAction()).onFirst().performSemanticsAction(SemanticsActions.ScrollToIndex) { it(21) }
        until("second page") { hasText("Disney Film 20") }
    }

    @Test
    fun miseEnPageMobileEtTv() = runDesktopComposeUiTest(412, 860) {
        showSearch(device = LsDevice.Phone)
        until("mobile explore") { hasText("Explorer par humeur") }
    }

    @Test
    fun miseEnPageTvAvecClavier() = runDesktopComposeUiTest(1280, 720) {
        showSearch(device = LsDevice.Tv, lang = "en")
        until("tv explore") { hasText("Explore by mood") }
        assertTrue(hasText("Explore by studio"))
    }

    @Test
    fun pariteTauriSidebarMeilleurResultatCompteursEtRecentes() = runDesktopComposeUiTest(1280, 800) {
        val nav = FakeNavigator()
        val hits = listOf(
            TitleSummary(
                id = "101",
                type = MediaType.Movie,
                title = "Disney Classics",
                year = 2023,
                rating = 8.4,
                overview = "Une aventure magique des studios Disney.",
            ),
            TitleSummary("102", MediaType.Movie, "Disney Tales", year = 2022, rating = 7.9),
            TitleSummary("103", MediaType.Series, "Disney Legends", year = 2021, rating = 7.6),
        )
        showSearch(graph = SearchTestGraph(searchResults = hits), nav = nav)

        until("hint and services") {
            hasText("Un titre, une personnalité, une réplique, ou le film décrit avec tes mots.") &&
                hasText("Services de streaming")
        }

        // Cliquer le studio Disney lance la recherche : meilleur résultat, compteurs, studio header, suggestions & récentes
        onAllNodesWithText("Disney").onFirst().performClick()
        until("best result and studio") {
            hasText("MEILLEUR RÉSULTAT") && hasText("Films Disney") && hasText("Recherches récentes")
        }
        assertTrue(hasText("Film · 2023 · ★ 8,4"))
        assertTrue(hasText("Plus d'infos"))
        assertTrue(hasText("Tout"))
        assertTrue(hasText("Personnalités"))
        assertTrue(hasText("Effacer"))

        // Cliquer « Plus d'infos » ouvre la fiche du meilleur résultat
        onAllNodesWithText("Plus d'infos").onFirst().performClick()
        assertTrue(nav.current is Route.Detail)

        // Cliquer « Effacer » vide les recherches récentes
        onAllNodesWithText("Effacer").onFirst().performClick()
        until("recent cleared") { !hasText("Recherches récentes") }
    }
}
