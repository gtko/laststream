package app.laststream.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.onSizeChanged
import app.laststream.player.mpv.MpvLoader
import app.laststream.player.mpv.MpvPlayerEngine
import app.laststream.player.mpv.Size
import app.laststream.player.mpv.SwVideoRenderer
import app.laststream.player.mpv.UnavailablePlayerEngine
import app.laststream.player.mpv.VideoFrame
import app.laststream.player.mpv.VideoGeometry
import org.jetbrains.skia.Image
import org.jetbrains.skia.Rect
import org.jetbrains.skia.SamplingMode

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

/**
 * Diagnostic du mode `--smoke` du bureau : charge libmpv par le chemin normal ([MpvLoader]) sans créer de lecteur.
 * Renvoie null si libmpv se charge, sinon la raison de l'échec.
 */
fun desktopLibmpvLoadError(): String? = MpvLoader.loaded.exceptionOrNull()?.let { it.message ?: it.toString() }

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
    val renderer: SwVideoRenderer? = (engine as? MpvPlayerEngine)?.renderer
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
                // Image rendue à la taille de la vue : échantillonnage linéaire ; agrandie (vidéo plus petite que
                // l'écran) : filtre cubique, net et sans crénelage, calculé par le GPU.
                val sampling = if (rect.width > image.width * 1.05f) SamplingMode.MITCHELL else SamplingMode.LINEAR
                drawIntoCanvas { canvas ->
                    canvas.nativeCanvas.drawImageRect(
                        image,
                        Rect.makeWH(image.width.toFloat(), image.height.toFloat()),
                        Rect.makeXYWH(rect.left, rect.top, rect.width, rect.height),
                        sampling,
                        null,
                        true,
                    )
                }
            },
    )
}
