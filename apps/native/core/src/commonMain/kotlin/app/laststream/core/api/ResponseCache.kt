package app.laststream.core.api

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement

/** Cache des réponses /lt. Les lecteurs d'une même URL partagent le transfert et le décodage JSON. */
class ResponseCache(private val clock: () -> Long, private val ttlMs: Long = 600_000L, private val maxEntries: Int = 256) {
    init { require(maxEntries > 0 && ttlMs > 0) }

    private data class Entry(val value: JsonElement, val expiresAt: Long)
    private val mutex = Mutex()
    private val entries = LinkedHashMap<String, Entry>()
    private val pending = mutableMapOf<String, CompletableDeferred<JsonElement?>>()

    private fun fresh(key: String) = entries[key]?.takeIf { it.expiresAt > clock() }?.value

    suspend fun get(key: String): JsonElement? = mutex.withLock { fresh(key) }

    suspend fun resolve(key: String, fetch: suspend () -> JsonElement): JsonElement {
        while (true) {
            var owner = false
            val request = mutex.withLock {
                fresh(key)?.let { return it }
                pending.getOrPut(key) {
                    owner = true
                    CompletableDeferred()
                }
            }
            if (owner) return publish(key, request, fetch)
            request.await()?.let { return it }
        }
    }

    private suspend fun publish(key: String, ticket: CompletableDeferred<JsonElement?>, fetch: suspend () -> JsonElement): JsonElement {
        try {
            val value = fetch()
            mutex.withLock {
                if (pending[key] === ticket) {
                    pending.remove(key)
                    entries.remove(key)
                    entries[key] = Entry(value, clock() + ttlMs)
                    if (entries.size > maxEntries) entries.remove(entries.keys.first())
                }
            }
            ticket.complete(value)
            return value
        } catch (e: Throwable) {
            withContext(NonCancellable) {
                mutex.withLock { if (pending[key] === ticket) pending.remove(key) }
            }
            if (e is CancellationException) ticket.complete(null) else ticket.completeExceptionally(e)
            throw e
        }
    }

    suspend fun clear() = mutex.withLock {
        entries.clear()
        pending.clear()
    }
}
