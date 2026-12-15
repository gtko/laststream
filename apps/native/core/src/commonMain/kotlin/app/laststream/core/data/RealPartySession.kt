package app.laststream.core.data

import app.laststream.core.api.ApiException
import app.laststream.core.api.ClientFrameDto
import app.laststream.core.api.LiveSocket
import app.laststream.core.api.ServerFrameDto
import app.laststream.core.api.SocketConnector
import app.laststream.core.model.*
import app.laststream.core.repo.PartySession
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/**
 * Client du protocole d'un salon (`PartyClient` de apps/web/src/party/client.ts) : WebSocket `/party/:id/ws?ticket=…`,
 * horloge serveur par ping/pong (rafale de 5 pings à 250 ms puis un toutes les 25 s, pong attendu 10 s), reconnexion
 * avec un ticket neuf et délais 0,5 s → 15 s, reprise par le `welcome` (état, participants, chat). Les codes de fermeture
 * 4000-4012 et les refus de `join` terminent la séance sans reconnexion.
 *
 * @param ticketUrl adresse WebSocket d'un ticket neuf (un ticket ne vaut que 60 s : redemandé à chaque connexion).
 */
class RealPartySession(
    override val roomId: String,
    private val ticketUrl: suspend () -> String,
    private val connector: SocketConnector,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val json: Json = Json { ignoreUnknownKeys = true; explicitNulls = false },
) : PartySession {
    private val mutable = MutableStateFlow(PartyState(roomId))
    override val state: StateFlow<PartyState> = mutable.asStateFlow()

    private var socket: LiveSocket? = null
    private var estimate = ClockEstimate()
    private var lastPongAt = 0L
    private var left = false
    private var job: Job? = null

    override fun serverNow(): Long = clock() + estimate.offsetMs

    /** Lance la connexion (et les reconnexions) dans [scope]. */
    fun start() {
        if (job == null) job = scope.launch { run() }
    }

    private fun emit(e: PartyEvent) {
        mutable.value = reduceParty(mutable.value, e)
    }

    private suspend fun run() {
        var attempt = 0
        while (!left) {
            emit(PartyEvent.Link(if (attempt == 0) PartyLink.Connecting else PartyLink.Reconnecting))
            val sock = try {
                connector.open(ticketUrl())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                partyEndOfRefusal((e as? ApiException)?.code)?.let { emit(PartyEvent.Ended(it)); return }
                delay(partyBackoff(attempt++))
                continue
            }
            val welcomed = serve(sock)
            if (left) break
            partyEndOfClose(sock.closeCode)?.let { emit(PartyEvent.Ended(it)); return }
            if (welcomed) attempt = 1
            emit(PartyEvent.Link(PartyLink.Reconnecting))
            delay(partyBackoff(attempt++))
        }
        emit(PartyEvent.Link(PartyLink.Closed))
    }

    /** Sert une connexion jusqu'à sa fermeture ; vrai si le `welcome` est arrivé. */
    private suspend fun serve(sock: LiveSocket): Boolean = coroutineScope {
        socket = sock
        lastPongAt = clock()
        val pinger = launch { pingLoop(sock) }
        var welcomed = false
        try {
            sock.incoming.collect { if (handle(it)) welcomed = true }
        } finally {
            pinger.cancel()
            socket = null
        }
        welcomed
    }

    private suspend fun pingLoop(sock: LiveSocket) {
        repeat(PING_BURST) {
            ping(sock)
            delay(PING_BURST_MS)
        }
        while (true) {
            delay(PING_EVERY_MS)
            if (clock() - lastPongAt > PING_EVERY_MS + PONG_TIMEOUT_MS) {
                sock.close(1000)
                return
            }
            ping(sock)
        }
    }

    private suspend fun ping(sock: LiveSocket) {
        runCatching { sock.send(encode(ClientFrameDto("ping", c = clock()))) }.onFailure { if (it is CancellationException) throw it }
    }

    /** Traite une trame ; vrai pour un `welcome`. */
    internal fun handle(text: String): Boolean {
        val frame = runCatching { json.decodeFromString(ServerFrameDto.serializer(), text) }.getOrNull() ?: return false
        if (frame.t == "pong") {
            val t0 = frame.c ?: return false
            val s = frame.s ?: return false
            lastPongAt = clock()
            estimate = estimate.add(t0, lastPongAt, s)
            emit(PartyEvent.Clock(estimate.offsetMs))
            return false
        }
        val event = frame.toEvent() ?: return false
        emit(event)
        return event is PartyEvent.Welcome
    }

    private fun encode(frame: ClientFrameDto): String = json.encodeToString(ClientFrameDto.serializer(), frame)

    private fun send(frame: ClientFrameDto) {
        val sock = socket ?: return
        val text = encode(frame)
        if (text.encodeToByteArray().size > MAX_FRAME_BYTES) return
        scope.launch { runCatching { sock.send(text) } }
    }

    override fun play(pos: Double) = send(ClientFrameDto("ctl", action = "play", pos = pos.coerceAtLeast(0.0)))
    override fun pause(pos: Double) = send(ClientFrameDto("ctl", action = "pause", pos = pos.coerceAtLeast(0.0)))
    override fun seek(pos: Double) = send(ClientFrameDto("ctl", action = "seek", pos = pos.coerceAtLeast(0.0)))

    override fun sendChat(text: String) {
        cleanChat(text)?.let { send(ClientFrameDto("chat", text = it)) }
    }

    override fun react(emoji: String) {
        if (emoji in PARTY_REACTIONS) send(ClientFrameDto("react", emoji = emoji))
    }

    override fun setReady(ready: Boolean, quality: String?) = send(ClientFrameDto("ready", ready = ready, quality = quality))

    override fun start(countdownSec: Int) = send(ClientFrameDto("start", countdown = clampCountdown(countdownSec)))

    override fun leave() {
        if (left) return
        left = true
        val sock = socket
        scope.launch {
            runCatching { sock?.close(1000) }
            emit(PartyEvent.Link(PartyLink.Closed))
            scope.cancel()
        }
    }

    companion object {
        const val PING_BURST = 5
        const val PING_BURST_MS = 250L
        const val PING_EVERY_MS = 25_000L
        const val PONG_TIMEOUT_MS = 10_000L
        const val MAX_FRAME_BYTES = 4096
    }
}
