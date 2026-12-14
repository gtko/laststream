package com.laststream.app

import android.content.ComponentCallbacks2
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.laststream.app.bridge.CapacitorBridgePlugin
import com.laststream.app.bridge.MemoryTrim
import com.laststream.app.bridge.TvKeyLogic
import com.laststream.app.mpv.MpvHost

/**
 * Activité principale (WebView Tauri) : bord à bord, page arrêtée aux barres système ; en paysage, barres masquées ;
 * lecteur unifié mpv averti du cycle de vie ; filtrage des répétitions D-pad et relais des touches multimédia sur TV ;
 * délestage mémoire (`onTrimMemory` / `onLowMemory`) sur box 2 Go.
 */
class MainActivity : TauriActivity() {
    private var immersive = false
    private var isTv = false
    private var lastDpadAtMs = 0L
    private var lastMediaRepeatAtMs = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        // Écran de démarrage Android 12+ (thème AppTheme.NoActionBarLaunch), puis thème de l'app.
        installSplashScreen()
        super.onCreate(savedInstanceState)
        // APK de test de la CI : page inspectable depuis un PC (recette sur TV). Faux dans toute release.
        if (BuildConfig.LS_WEB_DEBUG) android.webkit.WebView.setWebContentsDebuggingEnabled(true)
        isTv = packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val content = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
            // Plein écran (paysage) : les barres apparues d'un glissement passent par-dessus, sans décaler la page.
            var types = WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            if (!immersive) types = types or WindowInsetsCompat.Type.systemBars()
            val bars = insets.getInsets(types)
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        applySystemBars(requestInsets = true)
    }

    private fun applySystemBars(requestInsets: Boolean) {
        val wantImmersive = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        val changed = wantImmersive != immersive
        immersive = wantImmersive
        val c = WindowCompat.getInsetsController(window, window.decorView)
        if (immersive) {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            c.show(WindowInsetsCompat.Type.systemBars())
        }
        if (requestInsets || changed) ViewCompat.requestApplyInsets(findViewById(android.R.id.content))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applySystemBars(requestInsets = true)
    }

    // Retour d'une boîte de dialogue ou d'une autre application : le système a pu réafficher les barres.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applySystemBars(requestInsets = false)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val keyCode = event.keyCode
        val mediaKey = TvKeyLogic.mediaDomKey(keyCode)
        if (mediaKey != null) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.repeatCount > 0) {
                    if (!TvKeyLogic.allowsMediaRepeat(keyCode)) return true
                    val now = SystemClock.uptimeMillis()
                    if (now - lastMediaRepeatAtMs < TvKeyLogic.DPAD_REPEAT_MIN_MS) return true
                    lastMediaRepeatAtMs = now
                } else {
                    lastMediaRepeatAtMs = SystemClock.uptimeMillis()
                }
                dispatchDomKey(mediaKey)
            }
            return true
        }
        if (isTv && TvKeyLogic.isDpadDirection(keyCode) && event.action == KeyEvent.ACTION_DOWN) {
            val now = SystemClock.uptimeMillis()
            if (TvKeyLogic.shouldThrottleRepeat(keyCode, event.action, event.repeatCount, now, lastDpadAtMs)) {
                return true
            }
            lastDpadAtMs = now
        }
        return super.dispatchKeyEvent(event)
    }

    private fun dispatchDomKey(domKey: String) {
        val wv = CapacitorBridgePlugin.active?.webView ?: return
        wv.evaluateJavascript(
            "(function(){var t=document.activeElement||document;t.dispatchEvent(new KeyboardEvent('keydown',{key:'$domKey',code:'$domKey',bubbles:true,cancelable:true}));})()",
            null,
        )
    }

    // Lecteur unifié (mpv sous la page) : la lecture en cours passe en image dans l'image.
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        MpvHost.onUserLeaveHint()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        MpvHost.onPipChanged(isInPictureInPictureMode)
        // Fenêtre d'image dans l'image fermée (croix) : l'activité ne revient pas au premier plan, la lecture se met en pause.
        if (!isInPictureInPictureMode) window.decorView.postDelayed({ if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) MpvHost.onHostStopped() }, 400)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        MemoryTrim.dispatch(level, CapacitorBridgePlugin.active?.webView)
    }

    override fun onLowMemory() {
        super.onLowMemory()
        MemoryTrim.dispatch(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL, CapacitorBridgePlugin.active?.webView)
    }

    override fun onStop() {
        super.onStop()
        MpvHost.onHostStopped()
    }
}
