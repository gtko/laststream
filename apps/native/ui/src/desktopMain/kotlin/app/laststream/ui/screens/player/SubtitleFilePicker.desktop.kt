package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import java.awt.FileDialog
import java.awt.Frame
import java.io.File

@Composable
internal actual fun rememberSubtitlePicker(onPicked: (String) -> Unit): () -> Unit = {
    val owner: Frame? = null
    val dialog = FileDialog(owner, "Sous-titres", FileDialog.LOAD)
    try {
        dialog.setFilenameFilter { _, name -> subtitleFileName(name) }
        dialog.isVisible = true
        chosenPath(dialog.directory, dialog.file)?.let(onPicked)
    } finally {
        dialog.dispose()
    }
}

internal fun chosenPath(directory: String?, file: String?): String? =
    if (directory == null || file == null || !subtitleFileName(file)) null else File(directory, file).absolutePath
