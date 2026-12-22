package app.laststream.ui.shell

import app.laststream.core.model.MediaType
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneKey
import app.laststream.core.model.RemotePlayerState
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.ScreenGraph
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/** Commandes reçues d'un téléphone appairé, jouées sur l'écran. */
class PhoneCommandTest {
    private val graph = ScreenGraph(null)
    private val nav = StackNavigator()
    private val targets = RemoteTargets()
    private val pressed = mutableListOf<PhoneKey>()

    private fun run(command: PhoneCommand) = runBlocking { runPhoneCommand(command, nav, targets, graph) { pressed += it } }

    @Test
    fun retourNeQuitteJamaisLApp() {
        run(PhoneCommand.Press(PhoneKey.Back))
        assertEquals(emptyList(), pressed)
        run(PhoneCommand.Press(PhoneKey.Ok))
        run(PhoneCommand.Search("phare"))
        assertEquals("phare", targets.search.value)
        assertEquals(Route.Search, nav.current)
        run(PhoneCommand.Press(PhoneKey.Back))
        assertEquals(listOf(PhoneKey.Ok, PhoneKey.Back), pressed)
        run(PhoneCommand.Home)
        assertEquals(Route.Home, nav.current)
    }

    @Test
    fun ouvrirUneFicheRemplaceLeLecteur() {
        nav.go(Route.Player(phonePlayRequest(graph.movie, emptyList())))
        run(PhoneCommand.Open(MediaType.Movie, "1001", play = false))
        assertEquals(listOf(Route.Home, Route.Detail(MediaType.Movie, "1001")), nav.entries.map { it.route })
        run(PhoneCommand.Open(MediaType.Movie, "1001", play = false))
        assertEquals(2, nav.entries.size)
    }

    @Test
    fun lancerReprendLaOuLOnEnEtait() {
        run(PhoneCommand.Open(MediaType.Series, "2001", play = true))
        val request = assertIs<Route.Player>(nav.current).request
        assertEquals(Triple(1, 3, 1010.0), Triple(request.season, request.episode, request.startSec))
        val fresh = phonePlayRequest(graph.series, emptyList())
        assertEquals(Triple(1, 1, 0.0), Triple(fresh.season, fresh.episode, fresh.startSec))
        assertNull(phonePlayRequest(graph.movie, emptyList()).season)
    }

    @Test
    fun commandesDuLecteurSansEffetSIlEstFerme() {
        run(PhoneCommand.Toggle)
        val got = mutableListOf<PhoneCommand.Playback>()
        targets.player = object : RemotePlayer {
            override fun snapshot(): RemotePlayerState = error("non demandé")
            override fun run(command: PhoneCommand.Playback) { got += command }
        }
        run(PhoneCommand.SeekBy(10.0))
        assertEquals(listOf<PhoneCommand.Playback>(PhoneCommand.SeekBy(10.0)), got)
    }
}
