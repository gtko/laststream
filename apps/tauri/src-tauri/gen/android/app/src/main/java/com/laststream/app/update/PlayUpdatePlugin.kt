package com.laststream.app.update

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability

@CapacitorPlugin(name = "LaststreamPlayUpdate")
class PlayUpdatePlugin : Plugin() {
    private val manager: AppUpdateManager by lazy { AppUpdateManagerFactory.create(context) }
    @Volatile private var listening = false

    private val stateListener = InstallStateUpdatedListener { state ->
        val total = state.totalBytesToDownload()
        val percent = if (total > 0) (state.bytesDownloaded() * 100 / total).toInt() else -1
        notifyListeners("playUpdateState", JSObject().put("status", state.installStatus()).put("percent", percent))
        if (state.installStatus() == InstallStatus.DOWNLOADED) manager.completeUpdate()
    }

    @PluginMethod
    fun check(call: PluginCall) {
        manager.appUpdateInfo
            .addOnSuccessListener { info -> call.resolve(describe(info)) }
            .addOnFailureListener { e -> call.reject(e.message ?: "Play Store indisponible", "unavailable") }
    }

    @PluginMethod
    fun start(call: PluginCall) {
        manager.appUpdateInfo
            .addOnSuccessListener { info ->
                val type = PlayUpdateLogic.chooseType(
                    available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE ||
                        info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS,
                    immediate = info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
                    flexible = info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
                )
                if (type == null) { call.reject("Aucune mise à jour à installer", "none"); return@addOnSuccessListener }
                launch(info, type, call)
            }
            .addOnFailureListener { e -> call.reject(e.message ?: "Play Store indisponible", "unavailable") }
    }

    private fun launch(info: AppUpdateInfo, type: Int, call: PluginCall?) {
        if (type == AppUpdateType.FLEXIBLE && !listening) {
            manager.registerListener(stateListener)
            listening = true
        }
        activity.runOnUiThread {
            try {
                manager.startUpdateFlow(info, activity, AppUpdateOptions.newBuilder(type).build())
                    .addOnSuccessListener { code ->
                        if (code == android.app.Activity.RESULT_OK) call?.resolve(JSObject().put("started", true))
                        else call?.reject("Mise à jour annulée", "cancelled")
                    }
                    .addOnFailureListener { e -> call?.reject(e.message ?: "Mise à jour impossible", "failed") }
            } catch (e: Exception) {
                call?.reject(e.message ?: "Mise à jour impossible", "failed")
            }
        }
    }

    private fun describe(info: AppUpdateInfo): JSObject {
        val available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
        return JSObject()
            .put("available", available)
            .put("versionCode", info.availableVersionCode())
            .put("immediate", info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE))
            .put("flexible", info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE))
            .put("staleDays", info.clientVersionStalenessDays() ?: -1)
    }

    override fun handleOnResume() {
        manager.appUpdateInfo.addOnSuccessListener { info ->
            if (info.installStatus() == InstallStatus.DOWNLOADED) {
                manager.completeUpdate()
            } else if (info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS &&
                info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)
            ) {
                launch(info, AppUpdateType.IMMEDIATE, null)
            }
        }
    }

    override fun handleOnDestroy() {
        if (listening) {
            manager.unregisterListener(stateListener)
            listening = false
        }
    }
}

object PlayUpdateLogic {
    fun chooseType(available: Boolean, immediate: Boolean, flexible: Boolean): Int? = when {
        !available -> null
        immediate -> AppUpdateType.IMMEDIATE
        flexible -> AppUpdateType.FLEXIBLE
        else -> null
    }
}
