package app.laststream.core.sources

import app.laststream.core.Fixtures
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals

class StreamMapperTest {
    private fun obj(s: String) = Json.parseToJsonElement(s).jsonObject

    @Test
    fun reponseDuServeur() {
        val res = StreamMapper.parseResponse(obj(Fixtures.STREAMS))
        assertEquals(2, res.sources.size) // le torrent « client » sans lien est écarté
        assertEquals(listOf(DeviceTarget("MonAddon", "https://addon.example/cfg/stream/movie/tt0133093.json")), res.deviceFetch)
        assertEquals(610.0, res.sources.first().score)
    }

    @Test
    fun enTetesDeLExtension() {
        assertEquals(mapOf("Cookie" to "a=b"), StreamMapper.headersOf(obj("""{"headers":{"Cookie":"a=b","X":1}}""")))
        assertEquals(mapOf("Referer" to "r"), StreamMapper.headersOf(obj("""{"proxyHeaders":{"request":{"Referer":"r"},"response":{"A":"b"}}}""")))
        assertEquals(emptyMap(), StreamMapper.headersOf(obj("{}")))
    }

    @Test
    fun nomDeLExtension() {
        assertEquals("Comet", StreamMapper.addonName(DeviceTarget("Comet", "https://x/y")))
        assertEquals("addon.example", StreamMapper.addonName(DeviceTarget("Addon amont", "https://www.addon.example:8443/s/stream/movie/tt1.json")))
    }

    @Test
    fun scoreSansObjetLaststream() {
        val target = DeviceTarget("A", "https://a/")
        val list = StreamMapper.parseAddonStreams(obj("""{"streams":[
            {"name":"A","title":"Film CAM 1080p","url":"https://a/1"},
            {"name":"A","title":"Film 720p TRUEFRENCH","url":"https://a/2"},
            {"name":"A","title":"Film 4K HDR","url":"https://a/3"}]}"""), target)
        assertEquals(listOf("https://a/3", "https://a/2", "https://a/1"), StreamMapper.sort(list).map { it.url })
        assertEquals("2160p", list[2].quality)
    }

    @Test
    fun detailsLaststreamLus() {
        val res = StreamMapper.parseResponse(obj("""{"streams":[{"name":"L","title":"Film","url":"https://a/1","laststream":{
            "resolution":"2160p","source":"BluRay REMUX","codec":"HEVC","hdr":["DV","HDR10"],"audio":["TrueHD","Atmos"],
            "cached":true,"estBitrateKbps":78000,"releaseGroup":"FGT","score":9}}]}"""))
        val s = res.sources.single()
        assertEquals("BluRay REMUX", s.sourceType)
        assertEquals("HEVC", s.codec)
        assertEquals(listOf("DV", "HDR10"), s.hdr)
        assertEquals(listOf("TrueHD", "Atmos"), s.audio)
        assertEquals(true, s.cached)
        assertEquals(78000L, s.bitrateKbps)
        assertEquals("FGT", s.releaseGroup)
        val bare = StreamMapper.parseResponse(obj("""{"streams":[{"name":"L","title":"Film 1080p","url":"https://a/2","laststream":{"source":"unknown","codec":""}}]}""")).sources.single()
        assertEquals(null, bare.sourceType)
        assertEquals(null, bare.codec)
        assertEquals(null, bare.bitrateKbps)
    }
}
