package app.laststream.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import app.laststream.core.Platform
import app.laststream.ui.design.Brand
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme

/** Appareil du design system pour une plateforme. */
fun Platform.lsDevice(): LsDevice = when (this) {
    Platform.AndroidPhone -> LsDevice.Phone
    Platform.AndroidTv -> LsDevice.Tv
    Platform.Desktop -> LsDevice.Desktop
}

/** Racine de l'interface, identique sur Android, Android TV et bureau. Les écrans viendront dans LsTheme. */
@Composable
fun App(platform: Platform) {
    LsTheme(device = platform.lsDevice()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Brand()
        }
    }
}
