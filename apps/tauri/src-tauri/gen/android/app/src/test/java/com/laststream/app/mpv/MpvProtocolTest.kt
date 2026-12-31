package com.laststream.app.mpv

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MpvProtocolTest {
    @Test fun knownPropertiesAreObservedAndSet() {
        assertEquals(MpvProtocol.Call.Observe("time-pos", MpvProtocol.Kind.DOUBLE), MpvProtocol.parse("""["mpv-observe-prop","time-pos"]"""))
        assertEquals(MpvProtocol.Call.Set("pause", true), MpvProtocol.parse("""["mpv-set-prop",["pause",true]]"""))
        assertEquals(MpvProtocol.Call.Set("volume", 50.0), MpvProtocol.parse("""["mpv-set-prop",["volume",50]]"""))
        assertEquals(MpvProtocol.Call.Set("sid", "no"), MpvProtocol.parse("""["mpv-set-prop",["sid","no"]]"""))
        assertEquals(MpvProtocol.Call.Set("demuxer-max-bytes", "512MiB"), MpvProtocol.parse("""["mpv-set-prop",["demuxer-max-bytes","512MiB"]]"""))
    }

    @Test fun unknownOrDangerousCallsAreRefused() {
        assertNull(MpvProtocol.parse("""["mpv-observe-prop","unknown-prop"]"""))
        assertNull(MpvProtocol.parse("""["mpv-set-prop",["volume",null]]"""))
        assertNull(MpvProtocol.parse("""["mpv-set-prop",["vo","gpu"]]"""))
        assertNull(MpvProtocol.parse("""["mpv-set-prop",["af","lavfi=[amovie=/etc/passwd]"]]"""))
        assertNull(MpvProtocol.parse("""["mpv-command",["run","calc"]]"""))
        assertNull(MpvProtocol.parse("""["mpv-command",["loadfile","a","replace","-1","script=evil.lua"]]"""))
        assertNull(MpvProtocol.parse("""["mpv-command",["loadfile","--script=x"]]"""))
        assertNull(MpvProtocol.parse("""["mpv-command",["sub-remove","0"]]"""))
        assertNull(MpvProtocol.parse("not json"))
        assertNull(MpvProtocol.parse("""["exec","rm"]"""))
    }

    @Test fun nightPresetBecomesTheFilter() {
        assertEquals(MpvProtocol.Call.Set("af", MpvProtocol.NIGHT_AUDIO_FILTER), MpvProtocol.parse("""["mpv-set-prop",["af","night"]]"""))
        assertEquals(MpvProtocol.Call.Set("af", ""), MpvProtocol.parse("""["mpv-set-prop",["af",""]]"""))
    }

    @Test fun loadfileIsNormalised() {
        assertEquals(MpvProtocol.Call.Command(listOf("loadfile", "https://x.y/a.mkv")), MpvProtocol.parse("""["mpv-command",["loadfile","https://x.y/a.mkv"]]"""))
        assertEquals(
            MpvProtocol.Call.Command(listOf("loadfile", "https://x.y/a.mkv", "replace", "-1", "start=+12.5")),
            MpvProtocol.parse("""["mpv-command",["loadfile","https://x.y/a.mkv","replace","start=+12.5"]]"""),
        )
        assertEquals(
            MpvProtocol.Call.Command(listOf("loadfile", "https://x.y/a.mkv", "replace", "-1", "start=+30")),
            MpvProtocol.parse("""["mpv-command",["loadfile","https://x.y/a.mkv","replace","-1","start=+30"]]"""),
        )
        val stop = MpvProtocol.parse("""["mpv-command",["stop"]]""") as MpvProtocol.Call.Command
        assertTrue(stop.changesMedia)
    }

    @Test fun framesAndWindowCalls() {
        assertEquals(MpvProtocol.Call.Frame(4, 1280), MpvProtocol.parse("""["mpv-frame",{"id":4,"maxWidth":1280}]"""))
        assertEquals(MpvProtocol.Call.Frame(5, 1920), MpvProtocol.parse("""["mpv-frame",{"id":5,"maxWidth":99999}]"""))
        assertEquals(MpvProtocol.Call.Fullscreen(true), MpvProtocol.parse("""["win-set-visibility",{"fullscreen":true}]"""))
        assertEquals(MpvProtocol.Call.Pip(true), MpvProtocol.parse("""["win-set-pip",{"pip":true}]"""))
        assertEquals(MpvProtocol.Call.Ignored, MpvProtocol.parse("""["mpv-set-gpu-video-processing",false]"""))
    }

    @Test fun jsonPropertiesAreDecoded() {
        val tracks = MpvProtocol.propValue("track-list", """[{"id":1,"type":"video"}]""")
        assertTrue(tracks is JSONArray)
        assertTrue(MpvProtocol.propValue("video-params", """{"w":1920}""") is JSONObject)
        assertEquals("Bonjour", MpvProtocol.propValue("sub-text", "Bonjour"))
        assertNull(MpvProtocol.propValue("time-pos", Double.NaN))
    }

    @Test fun endReasonsAndSizes() {
        assertEquals("eof", MpvProtocol.ended(0).getString("reason"))
        assertEquals("error", MpvProtocol.ended(4).getString("reason"))
        assertTrue(MpvProtocol.ended(4).has("error"))
        assertEquals(4, MpvProtocol.endReasonOf(false, false, 0.0, 0.0))
        assertEquals(0, MpvProtocol.endReasonOf(true, true, 10.0, 100.0))
        assertEquals(0, MpvProtocol.endReasonOf(true, false, 99.0, 100.0))
        assertEquals(2, MpvProtocol.endReasonOf(true, false, 40.0, 100.0))
        assertEquals(1280 to 720, MpvProtocol.scaledSize(1920, 1080, 1280))
        assertEquals(640 to 360, MpvProtocol.scaledSize(640, 360, 1280))
        assertEquals(0 to 0, MpvProtocol.scaledSize(0, 10, 1280))
    }

    @Test fun bufferIsCappedOnSmallMemoryDevices() {
        val gib = 1024L * 1024 * 1024
        assertEquals("${48L * 1024 * 1024}", MpvProtocol.capBuffer("demuxer-max-bytes", "512MiB", 2 * gib))
        assertEquals("${16L * 1024 * 1024}", MpvProtocol.capBuffer("demuxer-max-back-bytes", "64MiB", 2 * gib))
        assertEquals("${128L * 1024 * 1024}", MpvProtocol.capBuffer("demuxer-max-bytes", "1GiB", 3 * gib))
        assertEquals("512MiB", MpvProtocol.capBuffer("demuxer-max-bytes", "512MiB", 8 * gib))
        assertEquals("512MiB", MpvProtocol.capBuffer("demuxer-max-bytes", "512MiB", 0))
        assertEquals("20MiB", MpvProtocol.capBuffer("demuxer-max-bytes", "20MiB", 2 * gib))
        assertEquals("3600", MpvProtocol.capBuffer("cache-secs", "3600", 2 * gib))
        assertEquals("beaucoup", MpvProtocol.capBuffer("demuxer-max-bytes", "beaucoup", 2 * gib))
    }

    @Test fun bytesAreParsedWithUnits() {
        assertEquals(150L * 1024 * 1024, MpvProtocol.parseBytes("150MiB"))
        assertEquals(1024L * 1024 * 1024, MpvProtocol.parseBytes("1GiB"))
        assertEquals(2048L, MpvProtocol.parseBytes("2K"))
        assertEquals(67108864L, MpvProtocol.parseBytes("67108864"))
        assertNull(MpvProtocol.parseBytes("x"))
    }

    @Test fun tvZeroCopyAndFastStartOptions() {
        assertEquals("mediacodec,mediacodec-copy", MpvProtocol.HWDEC)
        assertEquals("gpu", MpvProtocol.videoOutput(false))
        assertEquals("mediacodec_embed", MpvProtocol.videoOutput(true))
        val map = MpvProtocol.TV_FAST_OPTIONS.toMap()
        assertEquals("yes", map["gpu-dumb-mode"])
        assertEquals("1048576", map["demuxer-lavf-probesize"])
        assertEquals("1", map["demuxer-lavf-analyzeduration"])
        assertEquals("yes", map["cache-pause-initial"])
        assertEquals("1.5", map["cache-pause-wait"])
        assertEquals("3", map["vd-lavc-threads"])
        assertEquals("auto-safe", map["audio-channels"])
        assertEquals("no", map["blend-subtitles"])
        assertEquals(MpvProtocol.Call.Set("alang", "fr,fra,fre"), MpvProtocol.parse("""["mpv-set-prop",["alang","fr,fra,fre"]]"""))
        assertEquals(MpvProtocol.Call.Set("slang", "fr,fra,fre"), MpvProtocol.parse("""["mpv-set-prop",["slang","fr,fra,fre"]]"""))
    }

    @Test fun lowMemCapsPauseWaitTrimMemoryAndFrames() {
        val gib = 1024L * 1024 * 1024
        val mib = 1024L * 1024
        assertEquals("1.5", MpvProtocol.capBuffer("cache-pause-wait", "5", 2 * gib))
        assertEquals("1", MpvProtocol.capBuffer("cache-pause-wait", "1", 2 * gib))
        assertEquals("5", MpvProtocol.capBuffer("cache-pause-wait", "5", 4 * gib))
        assertNull(MpvProtocol.trimBufferBytes(0, 2 * gib))
        assertEquals((24 * mib) to (8 * mib), MpvProtocol.trimBufferBytes(5, 2 * gib))
        assertEquals((16 * mib) to (8 * mib), MpvProtocol.trimBufferBytes(10, 2 * gib))
        assertEquals((8 * mib) to (4 * mib), MpvProtocol.trimBufferBytes(15, 2 * gib))
        assertEquals(640, MpvProtocol.frameMaxWidth(1280, 2 * gib))
        assertEquals(480, MpvProtocol.frameMaxWidth(480, 2 * gib))
        assertEquals(1280, MpvProtocol.frameMaxWidth(1280, 4 * gib))
        assertEquals(2, MpvProtocol.sampleSizeFor(1920, 1080, 640))
        assertEquals(4, MpvProtocol.sampleSizeFor(3840, 2160, 640))
        assertEquals(1, MpvProtocol.sampleSizeFor(640, 360, 640))
    }

    @Test fun directOutputLeavesOnlyWhenNeeded() {
        assertEquals(MpvProtocol.Call.Direct(true), MpvProtocol.parse("""["mpv-set-direct",true]"""))
        assertNull(MpvProtocol.parse("""["mpv-set-direct","gpu"]"""))
        assertTrue(MpvProtocol.subtitleNeedsGpu("hdmv_pgs_subtitle", 2160))
        assertTrue(MpvProtocol.subtitleNeedsGpu("ass", 1080))
        assertFalse(MpvProtocol.subtitleNeedsGpu("ass", 2160))
        assertFalse(MpvProtocol.subtitleNeedsGpu("subrip", 1080))
        assertFalse(MpvProtocol.subtitleNeedsGpu(null, 1080))
        assertEquals(MpvProtocol.DirectCheck.OK, MpvProtocol.directCheck("mediacodec", true, true, false))
        assertEquals(MpvProtocol.DirectCheck.OK, MpvProtocol.directCheck(null, false, false, true))
        assertEquals(MpvProtocol.DirectCheck.WAIT, MpvProtocol.directCheck(null, true, true, false))
        assertEquals(MpvProtocol.DirectCheck.FALLBACK, MpvProtocol.directCheck(null, true, true, true))
        assertEquals(MpvProtocol.DirectCheck.FALLBACK, MpvProtocol.directCheck("no", true, true, false))
        assertEquals(MpvProtocol.DirectCheck.FALLBACK, MpvProtocol.directCheck("mediacodec-copy", true, true, false))
        assertEquals(MpvProtocol.DirectCheck.FALLBACK, MpvProtocol.directCheck(null, false, true, false))
    }

    @Test fun directVideoKeepsItsRatio() {
        val none = MpvProtocol.Margins()
        assertEquals(MpvProtocol.Box(0, 0, 1920, 1080), MpvProtocol.videoBox(1920, 1080, 3840, 2160, none))
        assertEquals(MpvProtocol.Box(0, 140, 1920, 800), MpvProtocol.videoBox(1920, 1080, 3840, 1600, none))
        assertEquals(MpvProtocol.Box(240, 0, 1440, 1080), MpvProtocol.videoBox(1920, 1080, 640, 480, none))
        assertEquals(MpvProtocol.Box(0, 0, 1920, 1080), MpvProtocol.videoBox(1920, 1080, 0, 0, none))
        val mini = none.with("video-margin-ratio-left", 0.75).with("video-margin-ratio-top", 0.75)
        assertEquals(MpvProtocol.Box(1440, 810, 480, 270), MpvProtocol.videoBox(1920, 1080, 1920, 1080, mini))
    }

    @Test fun frameRateAndBufferRestore() {
        assertEquals(23.976f, MpvProtocol.matchableFps(23.976), 0.001f)
        assertEquals(0f, MpvProtocol.matchableFps(0.0), 0f)
        assertEquals(0f, MpvProtocol.matchableFps(Double.NaN), 0f)
        val mib = 1024L * 1024
        assertTrue(MpvProtocol.canRestoreBuffer(300 * mib, 150 * mib, false))
        assertFalse(MpvProtocol.canRestoreBuffer(200 * mib, 150 * mib, false))
        assertFalse(MpvProtocol.canRestoreBuffer(900 * mib, 150 * mib, true))
    }
}
