package com.laststream.app.bridge

import android.view.KeyEvent

object TvKeyLogic {
    const val DPAD_REPEAT_MIN_MS = 90L

    fun isDpadDirection(keyCode: Int): Boolean = when (keyCode) {
        KeyEvent.KEYCODE_DPAD_UP,
        KeyEvent.KEYCODE_DPAD_DOWN,
        KeyEvent.KEYCODE_DPAD_LEFT,
        KeyEvent.KEYCODE_DPAD_RIGHT -> true
        else -> false
    }

    fun shouldThrottleRepeat(
        keyCode: Int,
        action: Int,
        repeatCount: Int,
        nowMs: Long,
        lastAcceptedMs: Long,
    ): Boolean {
        if (action != KeyEvent.ACTION_DOWN || repeatCount <= 0 || !isDpadDirection(keyCode)) return false
        return lastAcceptedMs > 0L && (nowMs - lastAcceptedMs) in 0 until DPAD_REPEAT_MIN_MS
    }

    fun mediaDomKey(keyCode: Int): String? = when (keyCode) {
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
        KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay"
        KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause"
        KeyEvent.KEYCODE_MEDIA_REWIND -> "MediaRewind"
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "MediaFastForward"
        else -> null
    }

    fun allowsMediaRepeat(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_MEDIA_REWIND || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD
}
