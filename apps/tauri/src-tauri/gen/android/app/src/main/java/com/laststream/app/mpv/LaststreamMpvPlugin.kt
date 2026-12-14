package com.laststream.app.mpv

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Pont JS du lecteur unifié (LAST-1755) : `LaststreamMpv`.
 * - `isAvailable()` : `{available}` (libmpv chargée) ;
 * - `connect()` : `{info}` (propriétés de poignée de main, comme la coque PC), puis le signal `player-capabilities` ;
 * - `send({message})` : appel `[méthode, paramètre]` du protocole de la coque PC (voir MpvProtocol) ;
 * - `getDevice()` / `setDevice({volume?, brightness?})` : volume du système et luminosité (gestes du lecteur tactile).
 * Évènement `signal` : `{event, payload}` (mpv-prop-change, mpv-event-ended, mpv-event-video-ready, mpv-frame,
 * win-visibility-changed, win-pip-changed, player-capabilities).
 */
@CapacitorPlugin(name = "LaststreamMpv")
class LaststreamMpvPlugin : Plugin() {
    override fun load() {
        MpvHost.attach(activity, bridge.webView)
        MpvHost.prewarm(context)
        MpvHost.sink = MpvHost.Sink { event, payload ->
            notifyListeners("signal", JSObject().put("event", event).put("payload", payload))
        }
    }

    override fun handleOnDestroy() = MpvHost.onHostDestroyed(activity)

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        call.resolve(JSObject().put("available", MpvHost.available(context)))
    }

    @PluginMethod
    fun connect(call: PluginCall) {
        // La WebView n'est connue qu'une fois chargée : reprise à chaque connexion de la page.
        MpvHost.attach(activity, bridge.webView)
        if (!MpvHost.available(context)) { call.reject("libmpv indisponible", "unavailable"); return }
        val info = JSObject()
            .put("playerBackends", "[\"mpv\"]")
            .put("subtitleText", "true")
            .put("platform", "android")
        call.resolve(JSObject().put("info", info))
        MpvHost.announce()
    }

    @PluginMethod
    fun send(call: PluginCall) {
        val message = call.getString("message")
        if (message.isNullOrEmpty()) { call.reject("message manquant", "bad_request"); return }
        MpvHost.send(context, message)
        call.resolve()
    }

    @PluginMethod
    fun getDevice(call: PluginCall) {
        activity.runOnUiThread {
            call.resolve(JSObject().put("volume", MpvHost.deviceVolume()).put("brightness", MpvHost.brightness()).put("fullscreen", MpvHost.isFullscreen))
        }
    }

    @PluginMethod
    fun setDevice(call: PluginCall) {
        val volume = call.getDouble("volume")
        val brightness = call.getDouble("brightness")
        activity.runOnUiThread {
            val out = JSObject()
            if (volume != null) out.put("volume", MpvHost.setDeviceVolume(volume))
            if (brightness != null) { MpvHost.setBrightness(brightness); out.put("brightness", MpvHost.brightness()) }
            call.resolve(out)
        }
    }
}
