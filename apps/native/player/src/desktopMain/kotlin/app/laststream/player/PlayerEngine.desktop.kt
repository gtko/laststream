package app.laststream.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.onSizeChanged
import app.laststream.player.mpv.GlInterop
import app.laststream.player.mpv.GlVideoRenderer
import app.laststream.player.mpv.MpvLoader
import app.laststream.player.mpv.MpvPlayerEngine
import app.laststream.player.mpv.Size
import app.laststream.player.mpv.SwVideoRenderer
import app.laststream.player.mpv.UnavailablePlayerEngine
import app.laststream.player.mpv.VideoFrame
import app.laststream.player.mpv.VideoGeometry
import org.jetbrains.skia.DirectContext
import org.jetbrains.skia.Image
import org.jetbrains.skia.Rect
import org.jetbrains.skia.SamplingMode

/** Fournit le [DirectContext] OpenGL actif de la fenêtre bureau pour le rendu vidéo GPU zéro copie. */
val LocalSkiaDirectContextProvider = staticCompositionLocalOf<() -> DirectContext?> { { null } }

/** Recherche le [DirectContext] Skia actif dans une fenêtre Compose Desktop. */
fun findSkiaDirectContext(window: Any?): DirectContext? = GlInterop.findDirectContext(window)

/** Lecteur libmpv ; si libmpv manque, un lecteur qui signale l'erreur à chaque chargement (voir DESKTOP.md). */
actual fun createPlayerEngine(): PlayerEngine = createDesktopPlayerEngine()

internal fun createDesktopPlayerEngine(extraOptions: Map<String, String> = emptyMap()): PlayerEngine =
    MpvLoader.loaded.fold(
        onSuccess = { lib ->
            runCatching { MpvPlayerEngine(lib, extraOptions) }
                .getOrElse { UnavailablePlayerEngine("Lecteur indisponible : ${it.message}") }
        },
        onFailure = { UnavailablePlayerEngine("Lecteur indisponible : ${it.message}") },
    )

/** Image affichée par une surface ; fermée sur le fil de l'interface quand une autre la remplace. */
private class FrameHolder {
    var image: Image? = null
        private set

    fun accept(frame: VideoFrame?) {
        frame ?: return
        image?.close()
        image = frame.image
    }

    fun close() {
        image?.close()
        image = null
    }
}

/**
 * Image vidéo dessinée dans l'arbre Compose lui-même (pas de fenêtre native) : tout ce qui est posé par-dessus dans
 * la même `Box` (commandes, sous-titres de l'app, menus) s'affiche normalement, avec transparence et animations.
 */
@Composable
actual fun VideoSurface(engine: PlayerEngine, modifier: Modifier) {
    val mpv = engine as? MpvPlayerEngine
    val gl = mpv?.glRenderer
    var useSwFallback by remember(engine) { mutableStateOf(false) }
    if (gl != null && gl.isAvailable && !useSwFallback) {
        GlVideoSurface(gl, modifier) { useSwFallback = true }
    } else {
        SwVideoSurface(mpv?.renderer, modifier)
    }
}

@Composable
private fun GlVideoSurface(gl: GlVideoRenderer, modifier: Modifier, onFallback: () -> Unit) {
    val contextProvider = LocalSkiaDirectContextProvider.current
    val cachedContext = remember(contextProvider) { arrayOfNulls<DirectContext>(1) }
    Box(
        modifier
            .background(Color.Black)
            .drawBehind {
                // Lecture de l'état : chaque nouvelle trame GPU invalide ce seul dessin.
                gl.frames.longValue
                val gr = cachedContext[0]?.takeIf { !it.isClosed } ?: contextProvider()?.also { cachedContext[0] = it }
                var drawn = false
                drawIntoCanvas { canvas ->
                    drawn = gl.draw(canvas.nativeCanvas, size.width, size.height, gr)
                }
                if (!drawn && !gl.isAvailable) onFallback()
            },
    )
}

@Composable
private fun SwVideoSurface(renderer: SwVideoRenderer?, modifier: Modifier) {
    val holder = remember(renderer) { FrameHolder() }
    DisposableEffect(renderer) {
        onDispose {
            renderer?.setViewSize(0, 0)
            holder.close()
        }
    }
    Box(
        modifier
            .background(Color.Black)
            .onSizeChanged { renderer?.setViewSize(it.width, it.height) }
            .drawBehind {
                renderer ?: return@drawBehind
                // Lecture de l'état : chaque nouvelle image invalide ce seul dessin (pas de recomposition).
                renderer.frames.longValue
                holder.accept(renderer.takeFrame())
                val image = holder.image ?: return@drawBehind
                val rect = VideoGeometry.fit(Size(image.width, image.height), size.width, size.height)
                // Échantillonnage bilinéaire matériel GPU : fluide en 60 i/s même en agrandissement vers un écran 4K.
                drawIntoCanvas { canvas ->
                    canvas.nativeCanvas.drawImageRect(
                        image,
                        Rect.makeWH(image.width.toFloat(), image.height.toFloat()),
                        Rect.makeXYWH(rect.left, rect.top, rect.width, rect.height),
                        SamplingMode.LINEAR,
                        null,
                        true,
                    )
                }
            },
    )
}
