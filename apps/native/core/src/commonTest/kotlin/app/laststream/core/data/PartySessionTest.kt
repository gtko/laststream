package app.laststream.core.data

import app.laststream.core.FakeConnector
import app.laststream.core.FakeSocket
import app.laststream.core.SocialFixtures
import app.laststream.core.api.ApiException
import app.laststream.core.api.SocketConnector
import app.laststream.core.model.PartyEnd
import app.laststream.core.model.PartyLink
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Client du protocole des salons (RealPartySession) sur une fausse WebSocket et une horloge virtuelle. */
class PartySessionTest {
    private var now = 1_000_000L

    private fun TestScope.session(connector: SocketConnector, tickets: MutableList<String> = mutableListOf()): RealPartySession {
        val scope = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        var n = 0
        return RealPartySession(SocialFixtures.ROOM_ID, { "wss://app.test/party/x/ws?ticket=t${n++}".also { tickets += it } }, connector, scope, { now }).also { it.start() }
    }

    @Test
    fun leWelcomeDonneLEtatDuSalon() = runTest {
        val sock = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val s = session(FakeConnector(mutableListOf(sock)))
        runCurrent()
        val st = s.state.value
        assertEquals(PartyLink.Open, st.link)
        assertEquals("Alice", st.me)
        assertTrue(st.amHost)
        assertEquals(listOf("Salut"), st.chat.map { it.text })
        assertTrue(sock.sent.first().startsWith("""{"t":"ping","c":"""))
        s.leave()
        runCurrent()
    }

    @Test
    fun lePongCaleLHorlogeServeur() = runTest {
        val sock = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val s = session(FakeConnector(mutableListOf(sock)))
        runCurrent()
        val t0 = now
        now += 100
        sock.push("""{"t":"pong","c":$t0,"s":${t0 + 50 + 5_000}}""")
        runCurrent()
        assertEquals(5_000L, s.state.value.clockOffsetMs)
        assertEquals(now + 5_000L, s.serverNow())
        s.leave()
        runCurrent()
    }

    @Test
    fun lesCommandesPartentEnTramesDuProtocole() = runTest {
        val sock = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val s = session(FakeConnector(mutableListOf(sock)))
        runCurrent()
        s.play(12.5)
        s.pause(-3.0)
        s.seek(40.0)
        s.sendChat("  Salut  ")
        s.sendChat("   ")
        s.react("🍿")
        s.react("pas une réaction")
        s.setReady(true, "1080p")
        s.start(99)
        runCurrent()
        val frames = sock.sent.filter { !it.contains("\"ping\"") }
        assertEquals(
            listOf(
                """{"t":"ctl","action":"play","pos":12.5}""",
                """{"t":"ctl","action":"pause","pos":0.0}""",
                """{"t":"ctl","action":"seek","pos":40.0}""",
                """{"t":"chat","text":"Salut"}""",
                """{"t":"react","emoji":"🍿"}""",
                """{"t":"ready","ready":true,"quality":"1080p"}""",
                """{"t":"start","countdown":10}""",
            ),
            frames,
        )
        s.leave()
        runCurrent()
    }

    @Test
    fun uneCoupureReconnecteAvecUnTicketNeuf() = runTest {
        val first = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val second = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val connector = FakeConnector(mutableListOf(first, second))
        val tickets = mutableListOf<String>()
        val s = session(connector, tickets)
        runCurrent()
        first.serverClose(1006)
        runCurrent()
        assertEquals(PartyLink.Reconnecting, s.state.value.link)
        advanceTimeBy(1_100)
        runCurrent()
        assertEquals(PartyLink.Open, s.state.value.link)
        assertEquals(2, tickets.toSet().size)
        s.leave()
        runCurrent()
    }

    @Test
    fun unCodeDeFermetureFinalTermineLaSeance() = runTest {
        val sock = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        val s = session(FakeConnector(mutableListOf(sock)))
        runCurrent()
        sock.serverClose(4003)
        runCurrent()
        assertEquals(PartyEnd.Kicked, s.state.value.end)
        assertEquals(PartyLink.Closed, s.state.value.link)
    }

    @Test
    fun unRefusDuTicketTermineLaSeance() = runTest {
        val s = session(SocketConnector { throw ApiException("room_full", 409) })
        runCurrent()
        assertEquals(PartyEnd.Full, s.state.value.end)
    }

    @Test
    fun uneTrameIllisibleEstIgnoree() = runTest {
        val sock = FakeSocket().apply {
            push("pas du json")
            push("""{"t":"inconnu"}""")
            push("""{"t":"pong"}""")
            push(SocialFixtures.WELCOME)
            push("""{"t":"join","participant":{"username":"Camille","avatarColor":"#7C5CFF","ready":true,"status":"ready"}}""")
            push("""{"t":"chat","line":{"id":"c2","from":"Camille","text":"Go","at":2,"pos":3.5}}""")
            push("""{"t":"state","state":{"playing":true,"pos":5,"at":10,"rev":2},"serverTime":10,"by":"Camille"}""")
            push("""{"t":"host","user":"Camille"}""")
            push("""{"t":"countdown","at":99,"by":"Alice"}""")
        }
        val s = session(FakeConnector(mutableListOf(sock)))
        runCurrent()
        val st = s.state.value
        assertEquals(listOf("Alice", "Camille"), st.participants.map { it.name })
        assertEquals("Camille", st.participants.single { it.host }.name)
        assertEquals(99L, st.countdownAt)
        assertEquals(true, st.playback?.playing)
        assertEquals(listOf("Salut", "Go"), st.chat.map { it.text })
        s.leave()
        runCurrent()
    }
}
