package app.laststream.ui.screens.player

import java.awt.Desktop
import java.io.File

internal actual fun openClipFolder(path: String): Boolean = runCatching {
    val file = File(path)
    val dir = if (file.isDirectory) file else file.parentFile ?: return false
    if (!dir.exists()) return false
    val os = System.getProperty("os.name").orEmpty().lowercase()
    if (os.contains("win") && file.isFile) {
        ProcessBuilder("explorer.exe", "/select,${file.absolutePath}").start()
        return true
    }
    if (Desktop.isDesktopSupported()) {
        Desktop.getDesktop().open(dir)
        return true
    }
    false
}.getOrDefault(false)
