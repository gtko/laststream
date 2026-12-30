package com.laststream.app.bridge

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager
import com.getcapacitor.Bridge
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.laststream.app.BuildConfig
import com.laststream.app.display.DisplayPlugin
import com.laststream.app.downloads.DownloadsPlugin
import com.laststream.app.mpv.LaststreamMpvPlugin
import com.laststream.app.mpv.MpvHost
import com.laststream.app.push.PushPlugin
import com.laststream.app.update.AppUpdatePlugin
import com.laststream.app.update.PlayUpdatePlugin
import org.json.JSONObject
import app.tauri.plugin.JSObject as TauriObject

@InvokeArg
internal class OpenExternalArgs {
    lateinit var url: String
}

@TauriPlugin
class CapacitorBridgePlugin(private val activity: Activity) : Plugin(activity) {
    private val bridge = Bridge(activity as AppCompatActivity, object : Bridge.Events {
        override fun hasListener(key: String): Boolean = this@CapacitorBridgePlugin.hasListener(key)
        override fun trigger(key: String, data: JSObject) = this@CapacitorBridgePlugin.trigger(key, toTauriObject(data))
        override fun requestPermissions(strings: Array<String>, done: () -> Unit) {
            PluginManager.requestPermissions(strings) { done() }
        }
    })

    init {
        bridge.register(LaststreamMpvPlugin())
        if (isPlayStore) bridge.register(PlayUpdatePlugin()) else bridge.register(AppUpdatePlugin())
        bridge.register(DownloadsPlugin())
        bridge.register(DisplayPlugin())
        bridge.register(PushPlugin())
        bridge.register(HttpPlugin())
        bridge.register(AppPlugin())
        active = bridge
    }

    override fun load(webView: WebView) {
        bridge.webView = webView
        MpvHost.attach(activity as AppCompatActivity, webView)
        webView.post { RendererGuard.install(webView, activity) }
        if (isTelevision()) {
            webView.settings.useWideViewPort = true
            webView.settings.loadWithOverviewMode = true
        }
        if (isPlayStore) {
            val ua = webView.settings.userAgentString.orEmpty()
            if (!ua.contains(STORE_UA)) webView.settings.userAgentString = "$ua $STORE_UA"
        }
    }

    private fun isTelevision(): Boolean =
        activity.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (activity.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION

    @Command
    fun call(invoke: Invoke) {
        val args = invoke.getArgs()
        val plugin = args.getString("plugin", null)
        val method = args.getString("method", null)
        if (plugin.isNullOrEmpty() || method.isNullOrEmpty()) {
            invoke.reject("Appel invalide", "bad_request")
            return
        }
        val options = args.optJSONObject("options")?.let { JSObject.fromJSONObject(it) } ?: JSObject()
        bridge.call(plugin, method, options, object : PluginCall.Sink {
            override fun resolve(data: JSObject?) {
                if (data == null) invoke.resolve() else invoke.resolve(toTauriObject(data))
            }

            override fun reject(error: JSObject) {
                val data = error.optJSONObject("data")?.let { toTauriObject(it) }
                invoke.reject(error.optString("message", "Erreur native"), error.optString("code").ifEmpty { null }, data)
            }
        })
    }

    @Command
    override fun registerListener(invoke: Invoke) {
        val event = invoke.getArgs().getString("event", null)
        super.registerListener(invoke)
        if (event != null) bridge.listenerAdded(event)
    }

    @Command
    fun openExternal(invoke: Invoke) {
        val url = invoke.parseArgs(OpenExternalArgs::class.java).url
        val uri = Uri.parse(url)
        if (uri.scheme != "http" && uri.scheme != "https") {
            invoke.reject("Lien refusé")
            return
        }
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Aucune application pour ce lien")
        }
    }

    override fun onNewIntent(intent: Intent) = bridge.lifecycle("newIntent", intent)
    override fun onResume(activity: AppCompatActivity) = bridge.lifecycle("resume")
    override fun onPause(activity: AppCompatActivity) = bridge.lifecycle("pause")
    override fun onRestart(activity: AppCompatActivity) = bridge.lifecycle("start")
    override fun onStop(activity: AppCompatActivity) = bridge.lifecycle("stop")
    override fun onDestroy(activity: AppCompatActivity) {
        bridge.lifecycle("destroy")
        if (active === bridge) active = null
    }

    override fun onConfigurationChanged(newConfig: Configuration) {}

    companion object {
        val isPlayStore: Boolean get() = BuildConfig.LS_STORE == "play"
        private const val STORE_UA = "LaststreamStore/play"

        @Volatile var active: Bridge? = null

        private fun toTauriObject(src: JSONObject): TauriObject {
            val out = TauriObject()
            val it = src.keys()
            while (it.hasNext()) {
                val key = it.next()
                out.put(key, src.opt(key))
            }
            return out
        }
    }
}
