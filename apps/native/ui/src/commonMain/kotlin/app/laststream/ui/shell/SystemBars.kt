package app.laststream.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.nav.Route

/** Barres du téléphone (heure, gestes) : cachées pendant une lecture, [onFullscreen] prévient l'activité. */
@Stable
class SystemBars(private val onFullscreen: (Boolean) -> Unit = {}) {
    var fullscreen by mutableStateOf(false)
        private set

    fun set(value: Boolean) {
        if (fullscreen == value) return
        fullscreen = value
        onFullscreen(value)
    }
}

val LocalSystemBars = staticCompositionLocalOf { SystemBars() }

/**
 * Garde l'interface entre les barres du téléphone, l'encoche et le clavier. Une lecture prend tout l'écran. Sans effet
 * sur TV et ordinateur, qui n'ont pas de barres.
 */
@Composable
internal fun SystemBarsPadding(bars: SystemBars, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalSystemBars provides bars) {
        val inner = if (bars.fullscreen) Modifier else Modifier.windowInsetsPadding(WindowInsets.safeDrawing)
        Box(Modifier.fillMaxSize().background(LocalLsColors.current.bg).then(inner)) { content() }
    }
}

/** Plein écran tant que [route] est un lecteur. */
@Composable
internal fun FullscreenFor(route: Route) {
    val bars = LocalSystemBars.current
    val video = route is Route.Player || route is Route.LiveTv
    DisposableEffect(bars, video) {
        bars.set(video)
        onDispose { bars.set(false) }
    }
}
