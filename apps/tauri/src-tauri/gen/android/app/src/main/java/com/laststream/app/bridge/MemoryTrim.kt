package com.laststream.app.bridge

import android.content.ComponentCallbacks2
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.WebView
import com.laststream.app.mpv.MpvHost

object MemoryTrim {
    private const val DEDUP_WINDOW_MS = 250L
    private val main = Handler(Looper.getMainLooper())

    @Volatile private var lastLevel = -1
    @Volatile private var lastAtMs = 0L

    internal fun shouldTrim(level: Int): Boolean =
        level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE

    internal fun shouldDispatch(level: Int, nowMs: Long): Boolean {
        if (!shouldTrim(level)) return false
        synchronized(this) {
            if (level == lastLevel && nowMs - lastAtMs in 0 until DEDUP_WINDOW_MS) return false
            lastLevel = level
            lastAtMs = nowMs
            return true
        }
    }

    internal fun resetForTest() {
        synchronized(this) {
            lastLevel = -1
            lastAtMs = 0L
        }
    }

    fun dispatch(level: Int, webView: WebView?) {
        if (!shouldDispatch(level, SystemClock.uptimeMillis())) return
        try { MpvHost.onTrimMemory(level) } catch (_: Throwable) {}
        if (webView == null) return
        val trimWeb = Runnable {
            try { webView.clearCache(false) } catch (_: Throwable) {}
            try {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('ls-trim-memory',{detail:{level:$level}}))",
                    null,
                )
            } catch (_: Throwable) {}
        }
        if (Looper.myLooper() == Looper.getMainLooper()) trimWeb.run() else main.post(trimWeb)
    }
}
