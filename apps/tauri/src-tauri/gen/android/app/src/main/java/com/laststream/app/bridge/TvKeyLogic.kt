package com.laststream.app.bridge

import android.view.KeyEvent

/**
 * Logique pure de filtrage des touches télécommande TV (sans dépendance WebView, testable en JUnit) :
 * - cadence maximale des répétitions D-pad (`repeatCount > 0`) à ~90 ms pour éviter les tempêtes d'évènements JNI/WebView ;
 * - traduction des touches multimédia matérielles en noms `KeyboardEvent.key` reconnus par le lecteur web (`player/keys.ts`).
 */
object TvKeyLogic {
    const val DPAD_REPEAT_MIN_MS = 90L

    fun isDpadDirection(keyCode: Int): Boolean = when (keyCode) {
        KeyEvent.KEYCODE_DPAD_UP,
        KeyEvent.KEYCODE_DPAD_DOWN,
        KeyEvent.KEYCODE_DPAD_LEFT,
        KeyEvent.KEYCODE_DPAD_RIGHT -> true
        else -> false
    }

    /** Retourne vrai si une répétition D-pad doit être écartée (trop proche de la précédente). */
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

    /** Nom DOM `KeyboardEvent.key` pour les touches multimédia matérielles de la télécommande, sinon null. */
    fun mediaDomKey(keyCode: Int): String? = when (keyCode) {
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
        KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay"
        KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause"
        KeyEvent.KEYCODE_MEDIA_REWIND -> "MediaRewind"
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "MediaFastForward"
        else -> null
    }

    /** Seuls Rewind / FastForward acceptent la répétition maintenue ; Play/Pause ignorent les répétitions. */
    fun allowsMediaRepeat(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_MEDIA_REWIND || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD
}
