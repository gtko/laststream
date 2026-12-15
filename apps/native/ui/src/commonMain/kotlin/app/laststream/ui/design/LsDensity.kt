package app.laststream.ui.design

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Largeurs logiques proposées sur TV (« Taille de l'interface », apps/web/src/ui/device.ts) ; 1600 par défaut. */
object LsTvWidth {
    const val SMALL = 1280
    const val DEFAULT = 1600
    const val LARGE = 1920
}

/** Taille logique de l'écran (en dp après [LsDensity]) et gabarit qui en découle. */
data class LsScreen(val width: Dp, val height: Dp, val layout: LsLayout)

/**
 * Échelle de l'interface, même rendu proportionnel partout :
 * - TV : la page est dessinée sur une largeur logique fixe ([tvWidth], 1280 à 1920 dp) puis mise à l'écran, comme la
 *   WebView de la box (meta viewport `width=1600`). Une TV 1080p à 1600 donne 1 dp = 1,2 px, en 4K 1 dp = 2,4 px ;
 *   les polices ne suivent pas le réglage système (fontScale 1), comme sur la box.
 * - Bureau et téléphone : 1 dp = 1 px CSS, la densité du système est gardée ; le gabarit (mobile, tablette, large)
 *   suit la largeur comme les media queries du web.
 */
@Composable
fun LsDensity(device: LsDevice, tvWidth: Int = LsTvWidth.DEFAULT, content: @Composable (LsScreen) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val base = LocalDensity.current
        val wPx = constraints.maxWidth
        val hPx = constraints.maxHeight
        val density = remember(device, tvWidth, wPx, base) { densityFor(device, tvWidth, wPx, base) }
        val screen = remember(density, wPx, hPx, device) {
            val w = with(density) { wPx.toDp() }
            val h = with(density) { hPx.toDp() }
            LsScreen(w, h, if (device == LsDevice.Tv) LsLayout.Wide else LsLayout.forWidth(w))
        }
        CompositionLocalProvider(LocalDensity provides density) { content(screen) }
    }
}

/** Densité appliquée (fonction pure, testée). */
internal fun densityFor(device: LsDevice, tvWidth: Int, widthPx: Int, base: Density): Density =
    if (device == LsDevice.Tv && widthPx > 0 && widthPx < Int.MAX_VALUE) {
        Density(density = widthPx / tvWidth.toFloat(), fontScale = 1f)
    } else base

/** Largeur au-delà de laquelle le contenu ne s'étire plus (pages de réglages, textes longs). */
val LsMaxReadable: Dp = 900.dp
