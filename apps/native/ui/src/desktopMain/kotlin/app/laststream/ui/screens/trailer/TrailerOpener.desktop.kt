package app.laststream.ui.screens.trailer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalUriHandler
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.TrailerDevice

/**
 * Bureau : le site YouTube dans le navigateur par défaut. Quand Java ne sait pas ouvrir le navigateur (bureaux Linux sans
 * prise en charge d'AWT), la commande du système prend le relais (xdg-open, rundll32, open).
 */
internal class DesktopTrailerOpener(
    private val browse: (String) -> Unit,
    private val os: String = System.getProperty("os.name").orEmpty(),
    private val exec: (List<String>) -> Unit = { ProcessBuilder(it).start() },
) : TrailerOpener {
    override val device = TrailerDevice.Desktop

    fun command(url: String): List<String> = when {
        os.startsWith("Windows", ignoreCase = true) -> listOf("rundll32", "url.dll,FileProtocolHandler", url)
        os.startsWith("Mac", ignoreCase = true) -> listOf("open", url)
        else -> listOf("xdg-open", url)
    }

    override fun open(targets: List<ExternalTarget>): Boolean = targets.filter { it.uri.startsWith("https://") }.any { t ->
        runCatching { browse(t.uri) }.isSuccess || runCatching { exec(command(t.uri)) }.isSuccess
    }
}

@Composable
internal actual fun rememberPlatformTrailerOpener(): TrailerOpener {
    val uri = LocalUriHandler.current
    return remember(uri) { DesktopTrailerOpener({ uri.openUri(it) }) }
}
