package app.laststream.ui.screens.streaming

import androidx.compose.runtime.Composable
import java.awt.FileDialog
import java.awt.Frame
import java.io.File

@Composable
internal actual fun rememberTextFilePicker(
    title: String,
    extensions: List<String>,
    onLoaded: (String) -> Unit,
): () -> Unit = {
    val owner: Frame? = null
    val dialog = FileDialog(owner, title, FileDialog.LOAD)
    try {
        dialog.setFilenameFilter { _, name ->
            val low = name.lowercase()
            extensions.any { ext -> low.endsWith(".$ext") }
        }
        dialog.isVisible = true
        val dir = dialog.directory
        val file = dialog.file
        if (dir != null && file != null) {
            runCatching { File(dir, file).readText() }.getOrNull()?.let(onLoaded)
        }
    } finally {
        dialog.dispose()
    }
}
