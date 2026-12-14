package com.laststream.app.display

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DisplayLogicTest {
    private fun o(w: Int, h: Int) = DisplayLogic.Output(w, h)

    private fun codec(name: String, mime: String, hw: Boolean = true, encoder: Boolean = false) =
        DisplayLogic.CodecDescriptor(name = name, isEncoder = encoder, hardwareAccelerated = hw, mimeTypes = listOf(mime))

    @Test fun tvBoxOutputsFourKWhileUiIs1080p() {
        assertEquals(o(3840, 2160), DisplayLogic.best(o(3840, 2160), o(1920, 1080)))
    }

    @Test fun orderDoesNotMatter() {
        assertEquals(o(3840, 2160), DisplayLogic.best(o(1920, 1080), o(3840, 2160)))
    }

    @Test fun portraitUsesShortSide() {
        assertEquals(1440, o(1440, 3120).shortSide)
        assertEquals(o(1440, 3120), DisplayLogic.best(o(1080, 2400), o(1440, 3120)))
    }

    @Test fun invalidOrMissingSizesAreIgnored() {
        assertEquals(o(1920, 1080), DisplayLogic.best(o(0, 0), null, o(1920, 1080)))
        assertNull(DisplayLogic.best(null, o(0, 1080), o(-1, -1)))
        assertNull(DisplayLogic.best())
    }

    @Test fun smallMemoryBoxIsCappedAt1080p() {
        val gib = 1024L * 1024 * 1024
        assertEquals(o(1920, 1080), DisplayLogic.forMemory(o(3840, 2160), 2 * gib))
        assertEquals(o(3840, 2160), DisplayLogic.forMemory(o(3840, 2160), 4 * gib))
        assertEquals(o(3840, 2160), DisplayLogic.forMemory(o(3840, 2160), 0))
        assertEquals(o(1280, 720), DisplayLogic.forMemory(o(1280, 720), 2 * gib))
        assertNull(DisplayLogic.forMemory(null, 2 * gib))
    }

    @Test fun totalMemMbConvertsBytesSafely() {
        assertEquals(0, DisplayLogic.totalMemMbFrom(0L))
        assertEquals(0, DisplayLogic.totalMemMbFrom(-512L))
        assertEquals(2048, DisplayLogic.totalMemMbFrom(2L * 1024 * 1024 * 1024))
        assertEquals(1900, DisplayLogic.totalMemMbFrom(1900L * 1024 * 1024 + 512))
    }

    @Test fun hwCodecsDetectsChromecastS905D3Profile() {
        val codecs = listOf(
            codec("OMX.amlogic.avc.decoder.awesome", "video/avc", hw = true),
            codec("OMX.amlogic.hevc.decoder.awesome", "video/hevc", hw = true),
            codec("OMX.amlogic.vp9.decoder.awesome", "video/x-vnd.on2.vp9", hw = true),
            codec("c2.android.av1.decoder", "video/av01", hw = false),
            codec("OMX.amlogic.avc.encoder", "video/avc", hw = true, encoder = true),
            codec("c2.amlogic.dv.decoder", "video/dolby-vision", hw = true),
        )
        val hw = DisplayLogic.hwCodecsFrom(codecs)
        assertTrue(hw.avc)
        assertTrue(hw.hevc)
        assertTrue(hw.vp9)
        assertFalse(hw.av1)
        assertTrue(hw.dolbyVision)
    }

    @Test fun hwCodecsIgnoresEncodersAndSoftwareDecoders() {
        val codecs = listOf(
            codec("c2.android.avc.decoder", "video/avc", hw = false),
            codec("OMX.google.hevc.decoder", "video/hevc", hw = false),
            codec("c2.qti.av1.encoder", "video/av01", hw = true, encoder = true),
        )
        val hw = DisplayLogic.hwCodecsFrom(codecs)
        assertEquals(DisplayLogic.HwCodecs(), hw)
    }

    @Test fun hardwareCodecNameHeuristicFiltersSoftwarePrefixes() {
        assertTrue(DisplayLogic.isHardwareCodecName("OMX.amlogic.hevc.decoder.awesome"))
        assertTrue(DisplayLogic.isHardwareCodecName("c2.qti.av1.decoder"))
        assertFalse(DisplayLogic.isHardwareCodecName("c2.android.av1.decoder"))
        assertFalse(DisplayLogic.isHardwareCodecName("OMX.google.h264.decoder"))
        assertFalse(DisplayLogic.isHardwareCodecName("OMX.ffmpeg.hevc.decoder"))
        assertFalse(DisplayLogic.isHardwareCodecName(""))
    }
}
