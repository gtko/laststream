package com.laststream.app.push

import android.Manifest
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.firebase.messaging.FirebaseMessaging

/**
 * Notifications push de l'app Android (LAST-1701), par FCM.
 * - `register({ projectId, appId, apiKey, senderId })` : initialise Firebase avec ces identifiants (gardés pour les
 *   démarrages suivants), demande la permission de notifier (API 33+), renvoie `{ token, granted }`.
 * - `token()` : `{ token, granted }` si Firebase est déjà configuré, sinon `{ token: null }`.
 * - évènement `open { url }` : une notification touchée (gardé jusqu'au premier écouteur : l'app a pu démarrer pour elle).
 */
@CapacitorPlugin(
    name = "LaststreamPush",
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")],
)
class PushPlugin : Plugin() {
    companion object {
        const val EXTRA_ROUTE = "com.laststream.app.PUSH_ROUTE"
    }

    override fun load() {
        consume(activity.intent)
    }

    override fun handleOnNewIntent(intent: Intent) {
        consume(intent)
    }

    private fun consume(intent: Intent?) {
        val route = PushLogic.safeRoute(intent?.getStringExtra(EXTRA_ROUTE)) ?: return
        intent?.removeExtra(EXTRA_ROUTE)
        notifyListeners("open", JSObject().put("url", route), true)
    }

    private fun granted(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    @PluginMethod
    fun register(call: PluginCall) {
        val config = PushSetup.Config(
            call.getString("projectId") ?: "",
            call.getString("appId") ?: "",
            call.getString("apiKey") ?: "",
            call.getString("senderId") ?: "",
        )
        if (listOf(config.projectId, config.appId, config.apiKey, config.senderId).any { it.isBlank() }) {
            call.reject("Configuration incomplète", "invalid_config")
            return
        }
        PushSetup.save(context, config)
        if (!PushSetup.ensure(context, config)) {
            call.reject("Firebase indisponible", "unavailable")
            return
        }
        PushSetup.ensureChannel(context)
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "registerAfterPermission")
            return
        }
        resolveToken(call)
    }

    @PermissionCallback
    fun registerAfterPermission(call: PluginCall) {
        resolveToken(call)
    }

    @PluginMethod
    fun token(call: PluginCall) {
        if (!PushSetup.ensure(context)) {
            call.resolve(JSObject().put("token", org.json.JSONObject.NULL).put("granted", granted()))
            return
        }
        resolveToken(call)
    }

    private fun resolveToken(call: PluginCall) {
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (task.isSuccessful && !task.result.isNullOrEmpty()) {
                    call.resolve(JSObject().put("token", task.result).put("granted", granted()))
                } else {
                    // Sans services Google Play (certaines box TV, téléphones sans Google) : pas de FCM.
                    call.reject("Jeton indisponible", "unavailable")
                }
            }
        } catch (e: Exception) {
            call.reject("Jeton indisponible", "unavailable")
        }
    }
}
