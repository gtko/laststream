package com.laststream.app

import android.app.Application
import android.content.ComponentCallbacks2
import com.laststream.app.bridge.CapacitorBridgePlugin
import com.laststream.app.bridge.MemoryTrim
import com.laststream.app.push.PushSetup

/**
 * Application : initialise Firebase (notifications push, LAST-1701) dès le démarrage du processus, y compris quand FCM le
 * réveille pour un message alors que l'app est fermée. Relaye aussi la pression mémoire (`onTrimMemory` / `onLowMemory`).
 */
class LaststreamApp : Application() {
    override fun onCreate() {
        super.onCreate()
        PushSetup.ensure(this)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        MemoryTrim.dispatch(level, CapacitorBridgePlugin.active?.webView)
    }

    override fun onLowMemory() {
        super.onLowMemory()
        MemoryTrim.dispatch(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL, CapacitorBridgePlugin.active?.webView)
    }
}
