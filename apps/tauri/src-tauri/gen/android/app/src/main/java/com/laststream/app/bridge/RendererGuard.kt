package com.laststream.app.bridge

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Process
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlin.system.exitProcess

/**
 * Processus de rendu de la WebView tué (mémoire pleine sur une box de 2 Go) : sans ce garde, Android ferme toute l'app et la TV
 * revient au lanceur. Le client de Tauri (RustWebViewClient, non héritable) est enveloppé : ses cinq méthodes lui sont renvoyées
 * telles quelles, et seule la perte du rendu est prise ici : l'app se relance d'elle-même, sur son écran d'accueil.
 */
class RendererGuard private constructor(private val inner: WebViewClient, private val activity: Activity) : WebViewClient() {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = inner.shouldInterceptRequest(view, request)
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = inner.shouldOverrideUrlLoading(view, request)
    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) = inner.onPageStarted(view, url, favicon)
    override fun onPageFinished(view: WebView, url: String) = inner.onPageFinished(view, url)
    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = inner.onReceivedError(view, request, error)

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.e(TAG, "rendu de la WebView perdu (tué par le système : ${detail.didCrash().not()}), relance de l'app")
        val launch = activity.packageManager.getLaunchIntentForPackage(activity.packageName)
            ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        try { if (launch != null) activity.startActivity(launch) } catch (t: Throwable) { Log.w(TAG, "relance impossible", t) }
        activity.finishAffinity()
        Process.killProcess(Process.myPid())
        exitProcess(0)
    }

    companion object {
        private const val TAG = "LaststreamRenderer"

        /** Pose le garde sur la WebView (Android 8+) et demande au système de garder son rendu en priorité. */
        fun install(webView: WebView, activity: Activity) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val current = webView.webViewClient
            if (current is RendererGuard) return
            webView.webViewClient = RendererGuard(current, activity)
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }
    }
}
