package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import java.awt.Desktop
import java.awt.Toolkit
import java.awt.datatransfer.StringSelection
import java.io.File

/** Bureau : pas de feuille de partage ; dossier ouvert dans l'explorateur, chemin copié. */
internal object DesktopClipSharer : ClipSharer {
    override fun share(path: String, text: String): Boolean = false

    override fun reveal(path: String): Boolean = runCatching {
        val dir = File(path).parentFile ?: return false
        if (!Desktop.isDesktopSupported()) return false
        Desktop.getDesktop().open(dir)
        true
    }.getOrDefault(false)

    override fun copy(text: String): Boolean = runCatching {
        Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(text), null)
        true
    }.getOrDefault(false)
}

@Composable
internal actual fun rememberClipSharer(): ClipSharer = remember { DesktopClipSharer }
