package app.laststream.desktop

import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import androidx.compose.ui.unit.dp
import app.laststream.core.Platform
import app.laststream.ui.App

fun main() = application {
    Window(onCloseRequest = ::exitApplication, title = "Laststream", state = rememberWindowState(width = 1600.dp, height = 900.dp)) {
        App(Platform.Desktop)
    }
}
