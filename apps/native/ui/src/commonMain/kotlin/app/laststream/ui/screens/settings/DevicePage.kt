package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.screens.detail.tx

/**
 * Réglages › Cet appareil (settingsPanels.ts `devicePanel`) : affichage (mode économie ; sur TV, taille de l'interface et
 * aperçus vidéo), puis « À propos ». Réglages propres à l'appareil, jamais envoyés au compte.
 */
@Composable
internal fun DevicePage(prefs: AppPreferences, profileName: String? = null) {
    val o = prefs.options
    val tv = Ls.metrics.isTv
    SettingsCard(tx("Affichage", "Display")) {
        SettingRow(tx("Mode économie", "Saver mode"), perfDesc(o.perfMode.value), first = true) {
            SettingSegmented(listOf("auto" to tx("Automatique", "Automatic"), "lite" to tx("Activé", "On"), "full" to tx("Désactivé", "Off")), o.perfMode.value) { o.perfMode.set(it) }
        }
        if (prefs.tvUi || Ls.metrics.device == LsDevice.Desktop) TvUiRow(prefs)
        if (tv) {
            SettingRow(tx("Taille de l’interface", "Interface size"), tx("Plus petit : plus de titres à l’écran.", "Smaller: more titles on screen.")) {
                SettingSegmented(
                    listOf(LsTvWidth.SMALL to tx("Grande", "Large"), LsTvWidth.DEFAULT to tx("Moyenne", "Medium"), LsTvWidth.LARGE to tx("Petite", "Small")),
                    prefs.tvWidth,
                ) { prefs.updateTvWidth(it) }
            }
            SwitchRow(
                tx("Aperçus vidéo sur l’accueil", "Video previews on the home page"),
                tx("Joue la bande-annonce dans l’aperçu des affiches ; coupé par défaut sur box TV pour garder 60 images par seconde.", "Plays the trailer in poster previews; off by default on TV boxes to keep 60 frames per second."),
                o.peekVideo,
            )
        }
    }
    DeviceDownloadsCard()
    SettingsCard(tx("Moteur de lecture", "Playback engine")) {
        SettingRow(
            tx("Moteur", "Engine"),
            tx("Automatique : mpv, puis VLC intégré si la vidéo ne démarre pas. Appliqué à la prochaine lecture.", "Automatic: mpv, then built-in VLC if the video doesn’t start. Applied at the next playback."),
            first = true,
        ) {
            SettingSelect(
                tx("Moteur de lecture", "Playback engine"),
                listOf("auto" to tx("Automatique", "Automatic"), "mpv" to "mpv", "libvlc" to tx("VLC intégré", "Built-in VLC")),
                o.desktopEngine.value,
            ) { o.desktopEngine.set(it) }
        }
    }
    DeviceDataCard(profileName)
    SettingsCard(tx("À propos", "About")) {
        SettingRow(tx("Version", "Version"), first = true) { SettingValue(LocalAppVersion.current) }
        LocalRenderInfo.current?.let { render -> SettingRow(tx("Rendu graphique", "Graphics rendering")) { SettingValue(render) } }
        SettingRow(tx("Appareil", "Device")) {
            SettingValue(
                when (Ls.metrics.device) {
                    LsDevice.Tv -> "Android TV"
                    LsDevice.Phone -> "Android"
                    LsDevice.Desktop -> tx("Ordinateur", "Computer")
                },
            )
        }
    }
}

/** Légende du mode économie (settingsPanels.ts `perfDesc`). */
internal fun perfDesc(mode: String): String {
    val what = tx(
        "Images plus légères, sans flous, animations ni vidéos en fond : plus fluide sur un petit appareil ou une connexion lente.",
        "Lighter images, no blur, animations or background videos: smoother on a small device or a slow connection.",
    )
    return if (mode == "auto") what + " " + tx("Choisi selon l’appareil.", "Chosen based on the device.") else what
}

/** « Interface TV » (ordinateur) : navigation aux flèches, comme avec une télécommande ; appliquée tout de suite. */
@Composable
private fun TvUiRow(prefs: AppPreferences) {
    val label = tx("Interface TV", "TV interface")
    SettingRow(label, tx("Navigation aux flèches, comme avec une télécommande : essaie-la au clavier (flèches, Entrée, Retour arrière).", "Arrow navigation, like with a remote: try it on the keyboard (arrows, Enter, Backspace).")) {
        SettingSwitch(prefs.tvUi, label) { prefs.updateTvUi(it) }
    }
}
