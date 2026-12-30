package com.laststream.app

import android.app.Application
import android.content.ComponentCallbacks2
import com.laststream.app.bridge.CapacitorBridgePlugin
import com.laststream.app.bridge.MemoryTrim
import com.laststream.app.push.PushSetup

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
