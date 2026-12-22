package app.laststream.core.data

import app.laststream.core.api.ApiException
import app.laststream.core.api.LiveSocket
import app.laststream.core.api.SocketConnector
import app.laststream.core.api.socketUrl
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneRemoteState
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.repo.PhoneRemote
import app.laststream.core.repo.Settings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/** Appairage de cet écran : identifiant et jeton, valables tant que l'écran revient au moins une fois par mois. */
data class ScreenPair(val id: String, val token: String)

/**
 * Télécommande par téléphone (`remote/screen.ts` du web) : l'écran ouvre un appairage avec le compte connecté, garde son
 * jeton, se connecte en WebSocket et demande une clé de QR code à usage unique. Les demandes « Parcourir » sont répondues
 * ici, sur le catalogue ; les autres commandes partent dans [commands].
 *
 * @param scope portée à un seul fil à la fois (les appels de l'interface et les trames s'y croisent).
 * @param openPair demande un appairage neuf au serveur (`POST /remote/pair`).
 */
class RealPhoneRemote internal constructor(
    private val base: String,
    private val settings: Settings,
    private val connector: SocketConnector,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val browse: PhoneBrowse,
    private val openPair: suspend () -> ScreenPair,
) : PhoneRemote {
    private val mutable = MutableStateFlow(PhoneRemoteState())
    override val state: StateFlow<PhoneRemoteState> = mutable.asStateFlow()

    private val received = MutableSharedFlow<PhoneCommand>(extraBufferCapacity = 32, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val commands: Flow<PhoneCommand> = received

    private var codeVisible = false
    private var link: Job? = null
    private var rearm: Job? = null
    private var socket: LiveSocket? = null
    private var screen: RemoteScreenState? = null
    private var sent: RemoteScreenState? = null
    private var sentAt = 0L

    // Appels de l'interface et trames du serveur : tout passe par [scope], une chose à la fois.

    override fun showCode(visible: Boolean) = onLink {
        codeVisible = visible
        when {
            visible && socket != null -> send(PhoneRemoteFrames.simple("arm"))
            visible -> connect()
            else -> hideCode()
        }
    }

    private fun onLink(block: suspend () -> Unit) {
        scope.launch { block() }
    }

    private fun hideCode() {
        rearm?.cancel()
        mutable.update { it.copy(qrUrl = null) }
        // Aucun téléphone : inutile de garder la connexion.
        if (mutable.value.phones.isEmpty()) stop()
    }

    override fun resume() = onLink { if (loadPair() != null) connect() }

    override fun publish(screen: RemoteScreenState) = onLink {
        this.screen = screen
        flush()
    }

    /** Un état identique n'est renvoyé que toutes les 5 s, pour que le téléphone recale la position. */
    private fun flush() {
        val s = screen ?: return
        if (socket == null || !mutable.value.anyOnline) return
        val now = clock()
        if (s == sent && now - sentAt < REPEAT_MS) return
        sent = s
        sentAt = now
        send(PhoneRemoteFrames.state(s, now))
    }

    override fun revoke(id: String?) = onLink {
        send(if (id == null) PhoneRemoteFrames.simple("revokeAll") else PhoneRemoteFrames.revoke(id))
    }

    override fun forget() = onLink {
        val old = socket
        savePair(null)
        link?.cancel()
        link = null
        socket = null
        rearm?.cancel()
        mutable.value = PhoneRemoteState()
        codeVisible = false
        if (old != null) {
            runCatching { old.send(PhoneRemoteFrames.simple("revokeAll")) }
            old.close()
        }
    }

    private fun stop() {
        val old = socket
        link?.cancel()
        link = null
        socket = null
        mutable.update { it.copy(status = PhoneRemoteStatus.Idle) }
        if (old != null) scope.launch { old.close() }
    }

    private fun send(text: String) {
        val s = socket ?: return
        scope.launch { runCatching { s.send(text) } }
    }

    private fun connect() {
        if (link?.isActive == true) return
        link = scope.launch { run() }
    }

    private suspend fun run() {
        var wait = RETRY_MS
        var repaired = false
        while (true) {
            mutable.update { it.copy(status = PhoneRemoteStatus.Connecting) }
            val pair = loadPair() ?: newPair() ?: return
            val greeted = serve(pair)
            if (greeted.ok) wait = RETRY_MS
            when (greeted.code) {
                UNAUTHORIZED, ENDED -> {
                    // Appairage effacé ou expiré : un nouveau est ouvert, une fois, si le QR code est demandé.
                    savePair(null)
                    mutable.value = PhoneRemoteState()
                    if (!codeVisible || repaired) return
                    repaired = true
                    continue
                }
                REPLACED -> {
                    mutable.update { it.copy(status = PhoneRemoteStatus.Idle) }
                    return
                }
            }
            delay(wait)
            wait = (wait * 2).coerceAtMost(RETRY_MAX_MS)
        }
    }

    private class Served(val ok: Boolean, val code: Int?)

    /** Une connexion, de l'ouverture à la fermeture. */
    private suspend fun serve(pair: ScreenPair): Served {
        val s = try {
            connector.open(socketUrl(base, "/remote/${pair.id}/ws?t=${pair.token}"))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return Served(ok = false, code = null)
        }
        socket = s
        sent = null
        var ok = false
        try {
            s.incoming.collect { if (handle(it, pair)) ok = true }
        } finally {
            socket = null
            rearm?.cancel()
            mutable.update { st -> st.copy(qrUrl = null, phones = st.phones.map { it.copy(online = false) }) }
        }
        return Served(ok, s.closeCode)
    }

    private suspend fun newPair(): ScreenPair? = try {
        openPair().also(::savePair)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val absent = (e as? ApiException)?.status in setOf(404, 501)
        mutable.update { it.copy(status = if (absent) PhoneRemoteStatus.Unavailable else PhoneRemoteStatus.Failed) }
        null
    }

    /** Traite une trame du serveur ; vrai pour `hello`. */
    private fun handle(raw: String, pair: ScreenPair): Boolean {
        val m = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return false
        when ((m["t"] as? JsonPrimitive)?.contentOrNull) {
            "hello" -> {
                mutable.update { it.copy(status = PhoneRemoteStatus.Ready) }
                phones(m["remotes"] as? JsonArray)
                if (codeVisible) send(PhoneRemoteFrames.simple("arm"))
                return true
            }
            "armed" -> armed(m, pair)
            "remotes" -> {
                phones(m["list"] as? JsonArray)
                // Clé prise par un téléphone : une autre est affichée pour le suivant.
                if (codeVisible && (m["armed"] as? JsonPrimitive)?.contentOrNull == "false") send(PhoneRemoteFrames.simple("arm"))
            }
            "cmd" -> command(m)
        }
        return false
    }

    private fun armed(m: JsonObject, pair: ScreenPair) {
        val key = (m["k"] as? JsonPrimitive)?.contentOrNull ?: return
        val expires = (m["exp"] as? JsonPrimitive)?.longOrNull ?: return
        if (!codeVisible) return
        mutable.update { it.copy(qrUrl = "${base.trimEnd('/')}/#/telecommande/${pair.id}.$key") }
        rearm?.cancel()
        rearm = scope.launch {
            // Un peu avant l'échéance : les horloges de l'écran et du serveur ne sont pas tout à fait d'accord.
            delay((expires - clock() - REARM_MARGIN_MS).coerceAtLeast(REARM_MIN_MS))
            send(PhoneRemoteFrames.simple("arm"))
        }
    }

    private fun phones(list: JsonArray?) {
        val hadPhone = mutable.value.anyOnline
        mutable.update { it.copy(phones = PhoneRemoteFrames.phones(list)) }
        // Un téléphone arrive : il reçoit l'état tout de suite.
        if (!hadPhone) sent = null
        flush()
    }

    private fun command(m: JsonObject) {
        val c = m["c"] as? JsonObject ?: return
        val command = PhoneRemoteFrames.command(c)
        if (command != null) {
            received.tryEmit(command)
            return
        }
        val phone = (m["rid"] as? JsonPrimitive)?.contentOrNull ?: return
        val request = (c["r"] as? JsonPrimitive)?.doubleOrNull
        scope.launch {
            val body = try {
                browse.answer(c)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                JsonObject(mapOf("kind" to JsonPrimitive("error")))
            }
            if (body != null) send(PhoneRemoteFrames.data(phone, request, body))
        }
    }

    private fun loadPair(): ScreenPair? {
        val parts = settings.get(PAIR_KEY)?.split(' ') ?: return null
        return if (parts.size == 2) ScreenPair(parts[0], parts[1]) else null
    }

    private fun savePair(pair: ScreenPair?) = settings.set(PAIR_KEY, pair?.let { "${it.id} ${it.token}" })

    internal companion object {
        const val PAIR_KEY = "laststream.remote.screen"

        // Codes de fermeture de services/core/src/remote/protocol.ts.
        const val UNAUTHORIZED = 4001
        const val REPLACED = 4009
        const val ENDED = 4010

        const val RETRY_MS = 2_000L
        const val RETRY_MAX_MS = 30_000L
        const val REPEAT_MS = 5_000L
        const val REARM_MARGIN_MS = 20_000L
        const val REARM_MIN_MS = 10_000L
    }
}
