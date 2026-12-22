package app.laststream.core.data

import app.laststream.core.FakeConnector
import app.laststream.core.FakeServer
import app.laststream.core.FakeSocket
import app.laststream.core.Fixtures
import app.laststream.core.api.ApiException
import app.laststream.core.api.SocketConnector
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.PairedPhone
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneKey
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.model.RemotePage
import app.laststream.core.model.RemotePlayerState
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.model.RemoteTrack
import app.laststream.core.repo.Settings
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Protocole de la télécommande (RealPhoneRemote) sur une fausse WebSocket et une horloge virtuelle. */
class RealPhoneRemoteTest {
    private val hello = """{"t":"hello","role":"screen","remotes":[]}"""
    private val oneOnline = """{"t":"remotes","list":[{"rid":"r1","name":"Pixel 8","online":true}],"armed":false}"""

    private class Bench(val remote: RealPhoneRemote, val job: Job, val settings: Settings, val received: MutableList<PhoneCommand>, val pairs: () -> Int)

    private fun TestScope.bench(
        connector: SocketConnector,
        settings: Settings = InMemorySettings(),
        openPair: suspend (Int) -> ScreenPair = { ScreenPair("pair$it", "jeton$it") },
    ): Bench {
        val job = Job()
        val scope = CoroutineScope(job + StandardTestDispatcher(testScheduler))
        var pairs = 0
        val remote = RealPhoneRemote("https://app.test/", settings, connector, scope, { testScheduler.currentTime }, PhoneBrowse(DemoGraph(simulate = false).catalog)) { openPair(++pairs) }
        val received = mutableListOf<PhoneCommand>()
        scope.launch { remote.commands.collect { received += it } }
        return Bench(remote, job, settings, received) { pairs }
    }

    private fun FakeSocket.types() = sent.map { Json.parseToJsonElement(it).jsonObject["t"]!!.jsonPrimitive.content }
    private fun FakeSocket.last() = Json.parseToJsonElement(sent.last()).jsonObject

    @Test
    fun leQrCodeMeneALaPageDuTelephoneEtSeRenouvelle() = runTest {
        val sock = FakeSocket()
        val con = FakeConnector(mutableListOf(sock))
        val b = bench(con)
        b.remote.showCode(true)
        runCurrent()
        assertEquals(PhoneRemoteStatus.Connecting, b.remote.state.value.status)
        assertEquals("wss://app.test/remote/pair1/ws?t=jeton1", con.urls.single())
        sock.push(hello)
        runCurrent()
        assertEquals(PhoneRemoteStatus.Ready, b.remote.state.value.status)
        assertEquals(listOf("arm"), sock.types())
        sock.push("""{"t":"armed","k":"cle","exp":300000}""")
        runCurrent()
        assertEquals("https://app.test/#/telecommande/pair1.cle", b.remote.state.value.qrUrl)
        // Nouvelle clé 20 s avant l'échéance.
        advanceTimeBy(279_000)
        assertEquals(1, sock.sent.size)
        advanceTimeBy(2_000)
        assertEquals(listOf("arm", "arm"), sock.types())
        // Fenêtre fermée, aucun téléphone : la connexion est rendue.
        b.remote.showCode(false)
        runCurrent()
        assertNull(b.remote.state.value.qrUrl)
        assertEquals(1000, sock.closeCode)
        b.job.cancel()
    }

    @Test
    fun unTelephonePiloteEtRecoitLEtat() = runTest {
        val sock = FakeSocket().apply { push(hello) }
        val b = bench(FakeConnector(mutableListOf(sock)))
        b.remote.showCode(true)
        b.remote.publish(RemoteScreenState(RemotePage.Home))
        runCurrent()
        assertEquals(listOf("arm"), sock.types(), "sans téléphone, l'état ne part pas")
        sock.push(oneOnline)
        runCurrent()
        assertEquals(listOf(PairedPhone("r1", "Pixel 8", true)), b.remote.state.value.phones)
        assertEquals(listOf("arm", "state", "arm"), sock.types())
        // État identique : renvoyé seulement toutes les 5 s.
        b.remote.publish(RemoteScreenState(RemotePage.Home)); runCurrent()
        assertEquals(3, sock.sent.size)
        advanceTimeBy(5_001)
        b.remote.publish(RemoteScreenState(RemotePage.Home)); runCurrent()
        assertEquals(4, sock.sent.size)
        val player = RemotePlayerState("Sintel", "S1", true, false, 12, 600, 0.5, false, listOf(RemoteTrack("1", "VF", true)), canNext = true)
        b.remote.publish(RemoteScreenState(RemotePage.Other, player)); runCurrent()
        val s = sock.last()["s"]!!.jsonObject
        assertEquals("page", s["route"]!!.jsonPrimitive.content)
        assertEquals("12", s["player"]!!.jsonObject["time"]!!.jsonPrimitive.content)
        assertEquals("VF", s["player"]!!.jsonObject["audio"]!!.jsonArray.single().jsonObject["label"]!!.jsonPrimitive.content)
        sock.push("""{"t":"cmd","rid":"r1","c":{"a":"nav","d":"down"}}""")
        sock.push("""{"t":"cmd","rid":"r1","c":{"a":"seek","by":-10}}""")
        sock.push("pas du json"); sock.push("""{"t":"inconnu"}"""); sock.push("""{"t":"cmd"}""")
        runCurrent()
        assertEquals(listOf(PhoneCommand.Press(PhoneKey.Down), PhoneCommand.SeekBy(-10.0)), b.received)
        b.remote.revoke("r1"); b.remote.revoke(null); runCurrent()
        assertEquals(listOf("revoke", "revokeAll"), sock.types().takeLast(2))
        b.job.cancel()
    }

    @Test
    fun parcourirRepondAuSeulTelephoneQuiDemande() = runTest {
        val sock = FakeSocket().apply { push(hello); push(oneOnline) }
        val b = bench(FakeConnector(mutableListOf(sock)))
        b.remote.showCode(true)
        runCurrent()
        suspend fun ask(c: String): JsonObject {
            val n = sock.sent.size
            sock.push("""{"t":"cmd","rid":"r1","c":$c}""")
            repeat(20) { if (sock.sent.size == n) { runCurrent(); advanceTimeBy(100) } }
            val m = sock.last()
            assertEquals("data", m["t"]!!.jsonPrimitive.content)
            assertEquals("r1", m["rid"]!!.jsonPrimitive.content)
            return m["d"]!!.jsonObject
        }
        val rows = ask("""{"a":"browse","r":7}""")
        assertEquals("rows", rows["kind"]!!.jsonPrimitive.content)
        assertEquals("7", rows["r"]!!.jsonPrimitive.content)
        assertEquals("find", ask("""{"a":"find","q":"sintel","r":8}""")["kind"]!!.jsonPrimitive.content)
        assertEquals(0, ask("""{"a":"find","q":"s","r":9}""")["items"]!!.jsonArray.size)
        val d = ask("""{"a":"detail","key":"movie:45745","r":10}""")
        assertTrue(d["kind"]!!.jsonPrimitive.content in setOf("detail", "error"))
        assertTrue(b.received.isEmpty())
        b.job.cancel()
    }

    @Test
    fun lesPannesReconnectentEtUnAppairageExpireEstRefait() = runTest {
        val first = FakeSocket()
        val second = FakeSocket()
        val third = FakeSocket()
        val con = FakeConnector(mutableListOf(first, second, third))
        val b = bench(con)
        b.remote.showCode(true); runCurrent()
        first.push(hello); runCurrent()
        first.serverClose(1006); runCurrent()
        assertEquals(1, con.urls.size)
        advanceTimeBy(2_001)
        assertEquals(2, con.urls.size)
        assertEquals(1, b.pairs())
        second.serverClose(4010); runCurrent()
        assertEquals(2, b.pairs())
        assertTrue(con.urls.last().contains("/pair2/"))
        // Refusé encore : on n'insiste pas.
        third.serverClose(4001); runCurrent()
        assertEquals(3, con.urls.size)
        assertEquals(PhoneRemoteStatus.Idle, b.remote.state.value.status)
        assertNull(b.settings.get(RealPhoneRemote.PAIR_KEY))
        b.job.cancel()
    }

    @Test
    fun ecranDejaAppaireReprisPuisRemplaceOuOublie() = runTest {
        val sock = FakeSocket().apply { push(hello) }
        val next = FakeSocket().apply { push(hello) }
        val con = FakeConnector(mutableListOf(sock, next))
        val b = bench(con, InMemorySettings(mapOf(RealPhoneRemote.PAIR_KEY to "ancien jeton")))
        b.remote.resume(); runCurrent()
        assertEquals("wss://app.test/remote/ancien/ws?t=jeton", con.urls.single())
        assertEquals(0, b.pairs())
        sock.serverClose(4009); runCurrent(); advanceTimeBy(60_000)
        assertEquals(1, con.urls.size, "un autre écran a pris la place")
        b.remote.resume(); runCurrent()
        b.remote.forget(); runCurrent()
        assertEquals("revokeAll", next.types().last())
        assertNull(b.settings.get(RealPhoneRemote.PAIR_KEY))
        b.job.cancel()
    }

    @Test
    fun serveurSansTelecommandeOuReseauCoupe() = runTest {
        val absent = bench(FakeConnector()) { throw ApiException("remote_unavailable", 501) }
        absent.remote.showCode(true); runCurrent()
        assertEquals(PhoneRemoteStatus.Unavailable, absent.remote.state.value.status)
        val down = bench(FakeConnector()) { throw ApiException(ApiException.NETWORK) }
        down.remote.showCode(true); runCurrent()
        assertEquals(PhoneRemoteStatus.Failed, down.remote.state.value.status)
        var tries = 0
        val noSocket = bench(SocketConnector { tries++; throw ApiException(ApiException.NETWORK) })
        noSocket.remote.showCode(true); runCurrent(); advanceTimeBy(6_100)
        assertEquals(3, tries, "2 s puis 4 s")
        absent.job.cancel(); down.job.cancel(); noSocket.job.cancel()
    }

    @Test
    fun commandesLues() {
        fun read(json: String) = PhoneRemoteFrames.command(Json.parseToJsonElement(json).jsonObject)
        assertEquals(PhoneCommand.Press(PhoneKey.Ok), read("""{"a":"ok"}"""))
        assertEquals(PhoneCommand.Press(PhoneKey.Back), read("""{"a":"back"}"""))
        assertEquals(PhoneCommand.Search("dune"), read("""{"a":"search","q":"dune"}"""))
        assertEquals(PhoneCommand.Open(MediaType.Series, "1399", true), read("""{"a":"open","key":"tv:1399","play":true}"""))
        assertEquals(PhoneCommand.Open(MediaType.Movie, "603", false), read("""{"a":"open","key":"movie:603"}"""))
        assertEquals(PhoneCommand.SeekTo(90.5), read("""{"a":"seekTo","t":90.5}"""))
        assertEquals(PhoneCommand.Volume(1.0), read("""{"a":"vol","v":4}"""))
        assertEquals(PhoneCommand.Mute(true), read("""{"a":"mute","on":true}"""))
        assertEquals(PhoneCommand.AudioTrack("2"), read("""{"a":"audio","id":"2"}"""))
        assertEquals(PhoneCommand.SubtitleTrack(null), read("""{"a":"sub","id":null}"""))
        for (bad in listOf("{}", """{"a":"nav","d":"haut"}""", """{"a":"open","key":"../x"}""", """{"a":"open"}""", """{"a":"seek"}""", """{"a":"mute"}""", """{"a":"autre"}"""))
            assertNull(read(bad), bad)
        assertEquals("Téléphone", PhoneRemoteFrames.phones(Json.parseToJsonElement("""[{"rid":"r1","name":" "},{"x":1},3]""").jsonArray).single().name)
    }

    @Test
    fun leGrapheDemandeUnAppairageAvecLeCompte() {
        val server = FakeServer().also { Fixtures.account(it); it.json(HttpMethod.Post, "/remote/pair", """{"id":"abc","token":"def"}""", 201) }
        val sock = FakeSocket().apply { push(hello) }
        val con = FakeConnector(mutableListOf(sock))
        val g = testGraph(server, sockets = con)
        runBlocking { g.auth.signIn("alice", "secret") }
        g.phoneRemote.showCode(true)
        val end = System.currentTimeMillis() + 5_000
        while (con.urls.isEmpty() && System.currentTimeMillis() < end) Thread.sleep(10)
        assertNotNull(con.urls.firstOrNull { it.endsWith("/remote/abc/ws?t=def") })
        g.phoneRemote.showCode(false)
    }
}
