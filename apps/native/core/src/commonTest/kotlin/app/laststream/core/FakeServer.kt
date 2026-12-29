package app.laststream.core

import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlin.concurrent.atomics.AtomicReference
import kotlin.concurrent.atomics.ExperimentalAtomicApi

/** Requête reçue par le faux serveur. */
data class Recorded(
    val method: HttpMethod,
    val url: String,
    val path: String,
    val query: Map<String, String>,
    val headers: Map<String, String>,
    val body: String?,
)

data class Reply(val status: Int = 200, val body: String = "", val headers: Map<String, String> = emptyMap())

/**
 * Faux services/core pour `ktor-client-mock` : routes (méthode + expression régulière sur le chemin) et journal des
 * requêtes. Une route inconnue répond 404 `{"error":"not_found"}`.
 */
@OptIn(ExperimentalAtomicApi::class)
class FakeServer {
    /** Le moteur répond depuis plusieurs fils à la fois : le journal est remplacé d'un bloc, jamais modifié sur place. */
    private val log = AtomicReference<List<Recorded>>(emptyList())
    val requests: List<Recorded> get() = log.load()
    private val routes = mutableListOf<Triple<HttpMethod, Regex, (Recorded) -> Reply>>()

    fun on(method: HttpMethod, path: String, reply: (Recorded) -> Reply) {
        routes.add(0, Triple(method, Regex("^$path$"), reply))
    }

    fun json(method: HttpMethod, path: String, body: String, status: Int = 200) = on(method, path) { Reply(status, body) }

    fun count(method: HttpMethod, path: String): Int = requests.count { it.method == method && Regex("^$path$").matches(it.path) }

    fun last(method: HttpMethod, path: String): Recorded = requests.last { it.method == method && Regex("^$path$").matches(it.path) }

    val engine = MockEngine { req ->
        val rec = Recorded(
            method = req.method,
            url = req.url.toString(),
            path = req.url.encodedPath,
            query = req.url.parameters.entries().associate { it.key to it.value.first() },
            headers = req.headers.entries().associate { it.key.lowercase() to it.value.first() },
            body = (req.body as? TextContent)?.text,
        )
        do { val seen = log.load() } while (!log.compareAndSet(seen, seen + rec))
        val handler = routes.firstOrNull { it.first == rec.method && it.second.matches(rec.path) }?.third
        val reply = handler?.invoke(rec) ?: Reply(404, """{"error":"not_found"}""")
        respond(
            content = reply.body,
            status = HttpStatusCode.fromValue(reply.status),
            headers = headersOf(*(mapOf(HttpHeaders.ContentType to "application/json") + reply.headers).map { it.key to listOf(it.value) }.toTypedArray()),
        )
    }
}
