package app.laststream.ui.shell

import app.laststream.ui.nav.Route
import app.laststream.ui.screens.library.LibraryTab
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Routes « Bibliothèque » et « Personne » : rail, niveau supérieur et pile de pages. */
class LibraryPersonNavigationTest {

    @Test
    fun leRailOuvreLaBibliothequeEtLaRouteEstDeNiveauSuperieur() {
        assertEquals(Route.Library(), routeForRailId("library"))
        assertEquals("library", Route.Library(LibraryTab.Hidden).railId)
        assertTrue(Route.Library().isTopLevel)
        assertTrue(Route.MyList.isTopLevel)
        assertFalse(Route.Person(287).isTopLevel)
    }

    @Test
    fun laPileOuvreLaBibliothequeEnNiveauSuperieurPuisEmpileLaPersonne() {
        val nav = StackNavigator()
        nav.navigateTop(Route.Library(LibraryTab.Watched))
        assertEquals(Route.Library(LibraryTab.Watched), nav.section)
        assertEquals(2, nav.entries.size)
        nav.go(Route.Person(287))
        assertEquals(Route.Person(287), nav.current)
        assertTrue(nav.back())
        assertEquals(Route.Library(LibraryTab.Watched), nav.current)
    }
}
