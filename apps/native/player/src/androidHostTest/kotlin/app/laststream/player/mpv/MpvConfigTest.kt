package app.laststream.player.mpv

import app.laststream.player.BufferLevel
import app.laststream.player.PlayerEvent
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MpvConfigTest {
    private val mib = 1024L * 1024
    private val gib = 1024L * mib
    private val box2g = 2 * gib
    private val phone6g = 6 * gib

    private fun opts(d: MpvConfig.Device, ca: String? = null, fonts: SubFonts.Selection? = null) =
        MpvConfig.initOptions(d, ca, fonts).toMap()

    @Test fun zeroCopyHardwareDecodingWithGpuOutput() {
        val o = opts(MpvConfig.Device(phone6g, tv = false))
        assertEquals("gpu", o["vo"])
        assertEquals("mediacodec,mediacodec-copy", o["hwdec"])
        assertEquals("android", o["gpu-context"])
        assertEquals("no", o["sid"])
        assertEquals("yes", o["idle"])
        assertFalse("gpu-dumb-mode" in o, "rendu complet sur un téléphone récent")
    }

    @Test fun tvGetsTheLightRendering() {
        val o = opts(MpvConfig.Device(box2g, tv = true))
        assertEquals("bilinear", o["scale"])
        assertEquals("no", o["deband"])
        assertEquals("no", o["dither-depth"])
        assertEquals("yes", o["vd-lavc-fast"])
        assertEquals("nonref", o["vd-lavc-skiploopfilter"])
        // Le rendu allégé est ajouté après le réglage général : il l'emporte (dernière valeur posée).
        assertEquals("1.5", MpvConfig.initOptions(MpvConfig.Device(box2g, tv = true), null, null).last { it.first == "cache-pause-wait" }.second)
    }

    @Test fun lowEndCoversTvAndSmallMemory() {
        assertTrue(MpvConfig.Device(8 * gib, tv = true).lowEnd)
        assertTrue(MpvConfig.Device(2 * gib, tv = false).lowEnd)
        assertFalse(MpvConfig.Device(6 * gib, tv = false).lowEnd)
        assertFalse(MpvConfig.Device(0, tv = false).lowEnd, "mémoire inconnue : pas de bridage")
    }

    @Test fun bufferIsCappedOnSmallMemory() {
        val o = opts(MpvConfig.Device(box2g, tv = true))
        assertEquals((48 * mib).toString(), o["demuxer-max-bytes"])
        assertEquals((16 * mib).toString(), o["demuxer-max-back-bytes"])
        assertEquals((64 * mib).toString(), opts(MpvConfig.Device(phone6g, false))["demuxer-max-bytes"])
        assertEquals((128 * mib).toString(), MpvConfig.capBuffer("demuxer-max-bytes", "512MiB", 3500 * mib))
        assertEquals("32MiB", MpvConfig.capBuffer("demuxer-max-bytes", "32MiB", box2g))
        assertEquals("1.5", MpvConfig.capBuffer("cache-pause-wait", "5", box2g))
        assertEquals("5", MpvConfig.capBuffer("cache-pause-wait", "5", 3500 * mib))
        assertEquals("abc", MpvConfig.capBuffer("demuxer-max-bytes", "abc", box2g))
        assertEquals("512MiB", MpvConfig.capBuffer("demuxer-max-bytes", "512MiB", 0))
    }

    @Test fun trimMemoryShrinksTheBuffer() {
        assertNull(MpvConfig.trimBufferBytes(0, box2g))
        assertEquals((24 * mib) to (8 * mib), MpvConfig.trimBufferBytes(5, phone6g))
        assertEquals((16 * mib) to (8 * mib), MpvConfig.trimBufferBytes(10, box2g))
        assertEquals((8 * mib) to (4 * mib), MpvConfig.trimBufferBytes(80, box2g))
    }

    @Test fun parsesByteSizes() {
        assertEquals(512 * mib, MpvConfig.parseBytes("512MiB"))
        assertEquals(gib, MpvConfig.parseBytes("1GiB"))
        assertEquals(150_000_000L, MpvConfig.parseBytes("150000000"))
        assertEquals(1536L, MpvConfig.parseBytes("1.5K"))
        assertNull(MpvConfig.parseBytes("beaucoup"))
    }

    @Test fun tlsAndFonts() {
        assertEquals("no", opts(MpvConfig.Device(phone6g, false))["tls-verify"])
        val o = opts(MpvConfig.Device(phone6g, false), ca = "/c/ca.pem", fonts = SubFonts.Selection("/f", listOf("Roboto-Regular.ttf"), "Roboto"))
        assertEquals("yes", o["tls-verify"])
        assertEquals("/c/ca.pem", o["tls-ca-file"])
        assertEquals("none", o["sub-font-provider"])
        assertEquals("/f", o["sub-fonts-dir"])
        assertEquals("Roboto", o["sub-font"])
    }

    @Test fun resolutionCappedAt1080pUnder3GiB() {
        assertEquals(1080, MpvConfig.maxVideoHeight(2160, box2g))
        assertEquals(720, MpvConfig.maxVideoHeight(720, box2g))
        assertEquals(2160, MpvConfig.maxVideoHeight(2160, phone6g))
        assertEquals(1080, MpvConfig.maxVideoHeight(0, box2g))
        assertEquals(0, MpvConfig.maxVideoHeight(0, phone6g))
    }

    @Test fun loadfileArguments() {
        assertContentEquals(arrayOf("loadfile", "https://x/a.mkv", "replace"), MpvConfig.loadfileArgs("https://x/a.mkv", 0.0))
        assertContentEquals(
            arrayOf("loadfile", "https://x/a.mkv", "replace", "-1", "start=+90"),
            MpvConfig.loadfileArgs("https://x/a.mkv", 90.0),
        )
        assertContentEquals(
            arrayOf("loadfile", "https://x/a.mkv", "replace", "-1", "start=+12.5"),
            MpvConfig.loadfileArgs("https://x/a.mkv", 12.5),
        )
        assertEquals(3, MpvConfig.loadfileArgs("https://x/a.mkv", Double.NaN).size)
    }

    @Test fun onlyMediaUrlsAreAccepted() {
        assertTrue(MpvConfig.isMediaUrl("https://cdn.example/v.m3u8"))
        assertTrue(MpvConfig.isMediaUrl("/storage/emulated/0/film.mkv"))
        assertTrue(MpvConfig.isMediaUrl("content://downloads/1"))
        assertFalse(MpvConfig.isMediaUrl("--script=evil.lua"))
        assertFalse(MpvConfig.isMediaUrl("lavfi://anullsrc"))
        assertFalse(MpvConfig.isMediaUrl("av://v4l2:/dev/video0"))
    }

    @Test fun headersAreSplitAndSanitised() {
        val h = MpvConfig.headers(
            linkedMapOf("User-Agent" to "Laststream/2", "Referer" to "https://a/", "Authorization" to "Bearer x,y", "X-Bad" to "a\r\nInjected: 1"),
        )
        assertEquals("Laststream/2", h.userAgent)
        assertEquals("https://a/", h.referrer)
        assertEquals(listOf("Authorization: Bearer x,y", "X-Bad: aInjected: 1"), h.fields)
        assertEquals(MpvConfig.Headers(null, null, emptyList()), MpvConfig.headers(emptyMap()))
    }

    @Test fun endOfFileBecomesAnEvent() {
        assertEquals(PlayerEvent.Ended, MpvConfig.endFileEvent(MpvConfig.END_EOF, 0))
        assertNull(MpvConfig.endFileEvent(MpvConfig.END_STOP, 0))
        assertNull(MpvConfig.endFileEvent(MpvConfig.END_REDIRECT, 0))
        val e = MpvConfig.endFileEvent(MpvConfig.END_ERROR, -13)
        assertTrue(e is PlayerEvent.Error && "Chargement" in e.message)
        assertTrue((MpvConfig.endFileEvent(MpvConfig.END_ERROR, -99) as PlayerEvent.Error).message.contains("-99"))
    }

    @Test fun frameCaptureSizes() {
        assertEquals(1280, MpvConfig.frameMaxWidth(1920, box2g))
        assertEquals(1280, MpvConfig.frameMaxWidth(1280, phone6g))
        assertEquals(64, MpvConfig.frameMaxWidth(1, phone6g))
        assertEquals(1920, MpvConfig.frameMaxWidth(99999, phone6g))
        assertEquals(2, MpvConfig.sampleSizeFor(1920, 1080, 640))
        assertEquals(4, MpvConfig.sampleSizeFor(3840, 2160, 640))
        assertEquals(1, MpvConfig.sampleSizeFor(640, 360, 640))
        assertEquals(640 to 360, MpvConfig.scaledSize(1920, 1080, 640))
        assertEquals(320 to 180, MpvConfig.scaledSize(320, 180, 640))
        assertEquals(0 to 0, MpvConfig.scaledSize(0, 180, 640))
    }

    @Test fun leTamponChoisiResteSousLePlafondDeLaMemoire() {
        val standard = MpvConfig.bufferOptions(BufferLevel.Standard, phone6g).toMap()
        assertEquals("${64 * mib}", standard["demuxer-max-bytes"])
        assertEquals("5", standard["cache-pause-wait"])
        val large = MpvConfig.bufferOptions(BufferLevel.Large, phone6g).toMap()
        assertEquals("512MiB", large["demuxer-max-bytes"])
        assertEquals("64MiB", large["demuxer-max-back-bytes"])
        val box = MpvConfig.bufferOptions(BufferLevel.Max, box2g).toMap()
        assertEquals("1.5", box["cache-pause-wait"])
        assertFalse(box["demuxer-max-bytes"] == "1024MiB", "plafonné sur une box de 2 Go")
    }
}
