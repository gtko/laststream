package app.laststream.core.sources

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals

class StreamMetadataTest {
    @Test fun lesEntetesDemandesParLeServeurRestentDisponibles() {
        val headers = Json.parseToJsonElement("""{"headers":{"X-Test":"1","nombre":3}}""").jsonObject
        assertEquals(mapOf("X-Test" to "1"), StreamMapper.headersOf(headers))
        val proxy = Json.parseToJsonElement("""{"headers":{"a":"b"},"proxyHeaders":{"request":{"Referer":"x"}}}""").jsonObject
        assertEquals(mapOf("Referer" to "x"), StreamMapper.headersOf(proxy))
    }

    @Test fun sourceDirecteAvecTailleLangueEtPenalite() {
        val raw = Json.parseToJsonElement("""{"streams":[{"url":"https://x/1","description":"1440p VFF 1,5 Go HDCAM"}]}""").jsonObject
        val stream = StreamMapper.parseResponse(raw).sources.single()
        assertEquals(1_500_000_000L, stream.sizeBytes)
        assertEquals(70.0, stream.score)
        assertEquals("1440p", stream.quality)
        assertEquals("1440p VFF 1,5 Go HDCAM", stream.label)
        assertEquals("source", StreamMapper.addonName(DeviceTarget("source", "invalide")))
    }

    @Test fun laListeDesExtensionsEcarteLesEntreesIncompletes() {
        val raw = Json.parseToJsonElement("""{"deviceFetch":[{"addonId":"a"},{"url":"https://exemple.net"}]}""").jsonObject
        assertEquals(emptyList(), StreamMapper.parseDeviceTargets(raw))
    }
}
