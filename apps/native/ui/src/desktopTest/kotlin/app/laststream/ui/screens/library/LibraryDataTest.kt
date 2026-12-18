package app.laststream.ui.screens.library

import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.ui.nav.LibraryTab
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Chargement des onglets : enrichissement plafonné de « Vus » et retrait d'un titre. */
class LibraryDataTest {
    private val graph = DemoGraph()

    @Test
    fun maBibliothequeEstLaMaListeDeLaFiche() = runBlocking {
        val t = TitleSummary("603", MediaType.Movie, "Matrix")
        graph.library.setInMyList(t, inList = true)
        assertTrue("603" in loadTab(graph, LibraryTab.Library, 1).titles.map { it.id })
        applyAction(graph, LibraryTab.Library, t)
        assertFalse(graph.library.myList.value.any { it.id == "603" })
        applyAction(graph, LibraryTab.Watched, t)
    }

    @Test
    fun vusEstEnrichiViaLeCatalogue() = runBlocking {
        val known = graph.catalog.home().first().items.first()
        graph.watched.setWatched(known.type, known.id, null, true)
        val rows = loadTab(graph, LibraryTab.Watched, WATCHED_PAGE)
        assertEquals(listOf(known.title), rows.titles.map { it.title })
        assertFalse(rows.hasMore)
    }

    @Test
    fun ficheIntrouvableDonneUnLibelleLisible() = runBlocking {
        Strings.current = Strings.fr
        graph.watched.setWatched(MediaType.Series, "999999", null, true)
        val rows = loadTab(graph, LibraryTab.Watched, WATCHED_PAGE)
        assertEquals("Série 999999", rows.titles.single().title)
    }

    @Test
    fun vusEstPlafonneEtSignaleLaSuite() = runBlocking {
        Strings.current = Strings.fr
        (1..5).forEach { graph.watched.setWatched(MediaType.Movie, "90$it", null, true) }
        val rows = loadTab(graph, LibraryTab.Watched, 3)
        assertEquals(3, rows.titles.size)
        assertTrue(rows.hasMore)
    }

    @Test
    fun lesAutresOngletsRelisentEtRetirent() = runBlocking {
        val t = TitleSummary("603", MediaType.Movie, "Matrix")
        graph.watched.setHidden(t, hidden = true)
        assertEquals(listOf(t), loadTab(graph, LibraryTab.Hidden, 1).titles)
        applyAction(graph, LibraryTab.Hidden, t)
        assertTrue(loadTab(graph, LibraryTab.Hidden, 1).titles.isEmpty())
    }

    @Test
    fun afficherPlusGardeLaListeEtEnrichitSeulementLaNouvelleTranche() = runBlocking {
        Strings.current = Strings.fr
        (1..5).forEach { graph.watched.setWatched(MediaType.Movie, "90$it", null, true) }
        val first = loadTab(graph, LibraryTab.Watched, 3)
        val counting = object : app.laststream.core.repo.CatalogRepository by graph.catalog {
            val asked = mutableListOf<String>()
            override suspend fun detail(type: MediaType, id: String): app.laststream.core.model.TitleDetail {
                asked += id
                return graph.catalog.detail(type, id)
            }
        }
        val more = extendWatched(graph.watched, counting, first, 5)
        assertEquals(5, more.titles.size)
        assertEquals(first.titles, more.titles.take(3))
        assertEquals(2, counting.asked.size)
        assertFalse(more.hasMore)
        assertEquals(LibraryTab.Watched, more.tab)
    }
}
