package com.laststream.app.bridge

import android.content.ComponentCallbacks2
import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class BridgeLogicTest {
    @Before
    fun reset() {
        MemoryTrim.resetForTest()
    }

    @Test fun dpadInitialPressNeverThrottled() {
        assertFalse(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.ACTION_DOWN, 0, 100L, 95L))
        assertFalse(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.ACTION_UP, 1, 100L, 95L))
    }

    @Test fun dpadRepeatsAreThrottledWithin90ms() {
        assertTrue(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.ACTION_DOWN, 1, 150L, 100L))
        assertTrue(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.ACTION_DOWN, 4, 189L, 100L))
        assertFalse(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.ACTION_DOWN, 4, 190L, 100L))
        assertFalse(TvKeyLogic.shouldThrottleRepeat(KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.ACTION_DOWN, 1, 120L, 100L))
    }

    @Test fun mediaDomKeysMapAllHardwareButtons() {
        assertEquals("MediaPlayPause", TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
        assertEquals("MediaPlay", TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_MEDIA_PLAY))
        assertEquals("MediaPause", TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_MEDIA_PAUSE))
        assertEquals("MediaRewind", TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_MEDIA_REWIND))
        assertEquals("MediaFastForward", TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD))
        assertNull(TvKeyLogic.mediaDomKey(KeyEvent.KEYCODE_DPAD_CENTER))
        assertTrue(TvKeyLogic.allowsMediaRepeat(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD))
        assertTrue(TvKeyLogic.allowsMediaRepeat(KeyEvent.KEYCODE_MEDIA_REWIND))
        assertFalse(TvKeyLogic.allowsMediaRepeat(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
    }

    @Test fun memoryTrimDeduplicatesSameLevelWithinWindow() {
        val mod = ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE
        val crit = ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL
        assertTrue(MemoryTrim.shouldDispatch(mod, 1000L))
        assertFalse(MemoryTrim.shouldDispatch(mod, 1100L))
        assertTrue(MemoryTrim.shouldDispatch(crit, 1150L))
        assertTrue(MemoryTrim.shouldDispatch(crit, 1500L))
        assertFalse(MemoryTrim.shouldTrim(0))
    }
}
