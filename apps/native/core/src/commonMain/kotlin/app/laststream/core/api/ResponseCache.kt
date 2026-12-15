package app.laststream.core.api

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement

/**
 * Cache mémoire des réponses `/lt` (le serveur répond `private, max-age=300` : 5 min minimum, comme l'app web). Les erreurs ne
 * sont jamais gardées. Taille bornée : au-delà de `maxEntries`, les entrées les plus anciennes partent.
 */
class ResponseCache(private val clock: () -> Long, private val ttlMs: Long = 10 * 60_000L, private val maxEntries: Int = 400) {
    private data class Entry(val value: JsonElement, val expiresAt: Long)

    private val mutex = Mutex()
    private val entries = LinkedHashMap<String, Entry>()

    suspend fun get(key: String): JsonElement? = mutex.withLock {
        val e = entries[key] ?: return@withLock null
        if (e.expiresAt > clock()) e.value else { entries.remove(key); null }
    }

    suspend fun put(key: String, value: JsonElement) = mutex.withLock {
        entries.remove(key)
        entries[key] = Entry(value, clock() + ttlMs)
        while (entries.size > maxEntries) entries.remove(entries.keys.first())
    }

    suspend fun clear() = mutex.withLock { entries.clear() }
}
