package app.laststream.core.api

import io.ktor.client.HttpClient
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocketSession
import io.ktor.websocket.CloseReason
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/** Connexion WebSocket texte (salon, canal social) : trames reçues, envoi, fermeture et code de fermeture du serveur. */
interface LiveSocket {
    /** Trames texte reçues ; le flux se termine à la fermeture (voir [closeCode]). */
    val incoming: Flow<String>
    /** Code de fermeture reçu du serveur (4000-4999 pour les salons), null tant qu'ouvert ou si inconnu. */
    val closeCode: Int?
    suspend fun send(text: String)
    suspend fun close(code: Int = 1000)
}

/** Ouvre une [LiveSocket] vers une adresse `ws(s)://…` ; un échec lève une `ApiException` `network`. */
fun interface SocketConnector {
    suspend fun open(url: String): LiveSocket
}

/** Adresse WebSocket d'un chemin relatif au serveur (`http` → `ws`, `https` → `wss`), comme `socketUrl` du web. */
fun socketUrl(base: String, wsPath: String): String {
    val b = base.trimEnd('/')
    val ws = when {
        b.startsWith("https://", ignoreCase = true) -> "wss://" + b.substring(8)
        b.startsWith("http://", ignoreCase = true) -> "ws://" + b.substring(7)
        else -> b
    }
    return ws + wsPath
}

/** Connecteur Ktor (OkHttp sur Android et bureau) : aucune donnée de compte ne part en en-tête, le ticket est dans l'URL. */
class KtorSocketConnector(engine: HttpClientEngine) : SocketConnector {
    private val http by lazy { HttpClient(engine) { install(WebSockets) } }

    override suspend fun open(url: String): LiveSocket {
        val session = try {
            http.webSocketSession(url)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw ApiException(ApiException.NETWORK, cause = e)
        }
        return object : LiveSocket {
            private var code: Int? = null
            override val closeCode: Int? get() = code
            override val incoming: Flow<String> = flow {
                while (true) {
                    val frame = session.incoming.receiveCatching().getOrNull() ?: break
                    if (frame is Frame.Text) emit(frame.readText())
                }
                code = runCatching { session.closeReason.await()?.code?.toInt() }.getOrNull()
            }
            override suspend fun send(text: String) { session.send(Frame.Text(text)) }
            override suspend fun close(code: Int) { runCatching { session.close(CloseReason(code.toShort(), "")) } }
        }
    }
}
