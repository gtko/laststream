package app.laststream.core.api

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class ResponseCacheTest {
    @Test fun uniteDeTravailEtExpiration() = runTest {
        var now = 0L
        var calls = 0
        val cache = ResponseCache({ now }, ttlMs = 10, maxEntries = 2)
        val results = List(25) { async { cache.resolve("a") { calls++; yield(); JsonPrimitive(1) } } }.awaitAll()
        assertEquals(1, calls)
        assertEquals(List(25) { JsonPrimitive(1) }, results)
        assertEquals(JsonPrimitive(1), cache.resolve("a") { error("doublon") })
        cache.resolve("b") { JsonPrimitive(2) }
        cache.resolve("c") { JsonPrimitive(3) }
        assertNull(cache.get("a"))
        now = 10
        assertNull(cache.get("b"))
        assertFailsWith<IllegalStateException> { cache.resolve("b") { error("réseau") } }
        assertEquals(JsonPrimitive(4), cache.resolve("b") { JsonPrimitive(4) })
    }

    @Test fun uneReponseTardiveNeRepeuplePasLeCacheApresDeconnexion() = runTest {
        val cache = ResponseCache({ 1L })
        val started = CompletableDeferred<Unit>()
        val gate = CompletableDeferred<Unit>()
        val first = async { cache.resolve("a") { started.complete(Unit); gate.await(); JsonPrimitive(0) } }
        started.await()
        cache.clear()
        cache.resolve("a") { JsonPrimitive(5) }
        gate.complete(Unit)
        assertEquals(JsonPrimitive(0), first.await())
        assertEquals(JsonPrimitive(5), cache.get("a"))
    }

    @Test fun leDepartDuPremierDemandeurNeBloquePasLeSuivant() = runTest {
        val cache = ResponseCache({ 1L })
        val started = CompletableDeferred<Unit>()
        val first = async { cache.resolve("a") { started.complete(Unit); kotlinx.coroutines.awaitCancellation() } }
        started.await()
        val second = async { cache.resolve("a") { JsonPrimitive(2) } }
        yield()
        first.cancel()
        assertEquals(JsonPrimitive(2), second.await())
    }
}
