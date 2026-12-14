package com.laststream.app.bridge

import android.app.Activity
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Processus de rendu de la WebView tué (mémoire pleine sur une box de 2 Go) : sans ce garde, Android ferme toute l'app et la TV
 * revient au lanceur. Le client de Tauri (`RustWebViewClient`, non héritable) est enveloppé : ses cinq méthodes lui sont renvoyées
 * telles quelles, et la perte du rendu recrée proprement la WebView (via `activity.recreate()`) sur l'URL courante sans tuer le
 * processus hôte.
 */
class RendererGuard private constructor(private val inner: WebViewClient, private val activity: Activity) : WebViewClient() {
    @Volatile private var currentUrl: String? = null

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = inner.shouldInterceptRequest(view, request)
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = inner.shouldOverrideUrlLoading(view, request)

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
        if (isAppUrl(url)) currentUrl = url
        inner.onPageStarted(view, url, favicon)
    }

    override fun onPageFinished(view: WebView, url: String) {
        if (isAppUrl(url)) currentUrl = url
        inner.onPageFinished(view, url)
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = inner.onReceivedError(view, request, error)

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.e(TAG, "rendu de la WebView perdu (tué par le système : ${detail.didCrash().not()}), recréation propre de la WebView")
        val target = currentUrl ?: view.url?.takeIf(::isAppUrl) ?: FALLBACK_URL
        val now = SystemClock.uptimeMillis()
        val loopDetected = synchronized(Companion) {
            if (now - lastCrashAtMs > CRASH_WINDOW_MS) crashCount = 0
            lastCrashAtMs = now
            crashCount += 1
            crashCount > MAX_CRASHES_IN_WINDOW
        }
        pendingRecoveryUrl = if (loopDetected) FALLBACK_URL else target
        try {
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
        } catch (t: Throwable) {
            Log.w(TAG, "nettoyage de la WebView morte", t)
        }
        if (!activity.isFinishing && !activity.isDestroyed) {
            activity.runOnUiThread {
                try {
                    activity.recreate()
                } catch (t: Throwable) {
                    Log.w(TAG, "recréation de l'activité impossible", t)
                }
            }
        }
        return true
    }

    companion object {
        private const val TAG = "LaststreamRenderer"
        private const val APP_HOST = "app.laststream.app"
        private const val FALLBACK_URL = "https://app.laststream.app/"
        private const val CRASH_WINDOW_MS = 15_000L
        private const val MAX_CRASHES_IN_WINDOW = 3

        @Volatile private var pendingRecoveryUrl: String? = null
        @Volatile private var lastCrashAtMs = 0L
        @Volatile private var crashCount = 0

        internal fun isAppUrl(url: String?): Boolean {
            if (url.isNullOrEmpty()) return false
            val uri = try { Uri.parse(url) } catch (_: Throwable) { return false }
            return uri.scheme == "https" && uri.host == APP_HOST
        }

        /**
         * Pose le garde sur la WebView (Android 8+), garde le rendu en priorité quand visible tout en laissant Android
         * le relâcher en arrière-plan (`waivedWhenNotVisible = true`), et recharge l'URL en cours après une recréation.
         */
        fun install(webView: WebView, activity: Activity) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val current = webView.webViewClient
            if (current !is RendererGuard) {
                webView.webViewClient = RendererGuard(current, activity)
                webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
            }
            val recover = pendingRecoveryUrl
            if (recover != null) {
                pendingRecoveryUrl = null
                webView.post {
                    try { webView.loadUrl(recover) } catch (t: Throwable) { Log.w(TAG, "rechargement après reprise impossible", t) }
                }
            }
        }
    }
}
