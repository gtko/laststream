package com.laststream.app.display

import android.app.ActivityManager
import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import android.view.Display
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Résolution réelle de la sortie vidéo (ODY-251) et capacités matérielles :
 * - `getOutput()` donne `{width, height}` en pixels physiques ;
 * - `getCapabilities()` donne `{totalMemMb, isTv, hwCodecs: {avc, hevc, vp9, av1, dolbyVision}}` pour le classement des sources.
 */
@CapacitorPlugin(name = "LaststreamDisplay")
class DisplayPlugin : Plugin() {
    @PluginMethod
    fun getOutput(call: PluginCall) {
        try {
            val display = (context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).getDisplay(Display.DEFAULT_DISPLAY)
            if (display == null) { call.reject("Écran indisponible", "no_display"); return }
            val mode = display.mode
            val real = Point().also { @Suppress("DEPRECATION") display.getRealSize(it) }
            val outputs = mutableListOf(DisplayLogic.Output(mode.physicalWidth, mode.physicalHeight), DisplayLogic.Output(real.x, real.y))
            // Une box réglée en 1080p mais « adaptée au contenu » passe en 4K à la demande : sur une TV, le plafond est le meilleur mode.
            if (isTelevision()) display.supportedModes.forEach { outputs.add(DisplayLogic.Output(it.physicalWidth, it.physicalHeight)) }
            val best = DisplayLogic.forMemory(DisplayLogic.best(*outputs.toTypedArray()), totalMemory())
            if (best == null) { call.reject("Écran illisible", "no_size"); return }
            call.resolve(JSObject().put("width", best.width).put("height", best.height))
        } catch (e: Exception) {
            call.reject("Écran illisible", "no_size")
        }
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val hw = detectHwCodecs()
        val codecs = JSObject()
            .put("avc", hw.avc)
            .put("hevc", hw.hevc)
            .put("vp9", hw.vp9)
            .put("av1", hw.av1)
            .put("dolbyVision", hw.dolbyVision)
        call.resolve(
            JSObject()
                .put("totalMemMb", DisplayLogic.totalMemMbFrom(totalMemory()))
                .put("isTv", isTelevision())
                .put("hwCodecs", codecs),
        )
    }

    private fun detectHwCodecs(): DisplayLogic.HwCodecs = try {
        val list = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.map { info ->
            DisplayLogic.CodecDescriptor(
                name = info.name,
                isEncoder = info.isEncoder,
                hardwareAccelerated = isHardwareDecoder(info),
                mimeTypes = info.supportedTypes.toList(),
            )
        }
        DisplayLogic.hwCodecsFrom(list)
    } catch (_: Exception) {
        DisplayLogic.HwCodecs()
    }

    private fun isHardwareDecoder(info: MediaCodecInfo): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.isHardwareAccelerated
        else DisplayLogic.isHardwareCodecName(info.name)

    private fun totalMemory(): Long = try {
        val info = ActivityManager.MemoryInfo()
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
        info.totalMem
    } catch (_: Exception) { 0L }

    private fun isTelevision(): Boolean =
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager)?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
}
