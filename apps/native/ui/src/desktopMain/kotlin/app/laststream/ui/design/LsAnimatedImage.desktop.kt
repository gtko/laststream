package app.laststream.ui.design

import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import org.jetbrains.skia.Bitmap
import org.jetbrains.skia.Codec
import org.jetbrains.skia.Data

/** Durée d'une image sans durée lisible (navigateurs : 100 ms). */
private const val DEFAULT_FRAME_MS = 100L

/** En dessous de 20 ms, les navigateurs jouent l'image à 100 ms : même règle ici. */
private const val MIN_FRAME_MS = 20

/** Durée d'affichage de l'image [i] (règle des navigateurs pour les durées trop courtes). */
internal fun frameDelayMs(durationMs: Int?): Long = durationMs?.takeIf { it >= MIN_FRAME_MS }?.toLong() ?: DEFAULT_FRAME_MS

/** Décodeur Skia : chaque image est lue à son tour dans le même tampon (les images dépendantes s'appuient sur la précédente). */
internal class SkiaFrames(bytes: ByteArray) : AutoCloseable {
    private val codec: Codec = Codec.makeFromData(Data.makeFromBytes(bytes))
    private val bitmap = Bitmap().apply { allocN32Pixels(codec.width, codec.height) }
    private val infos = codec.framesInfo
    val count: Int = maxOf(1, codec.frameCount)

    fun durationMs(i: Int): Long = frameDelayMs(infos.getOrNull(i)?.duration)

    /** Image [i] (à lire dans l'ordre : 0, 1, 2…). */
    fun frame(i: Int): ImageBitmap {
        val required = infos.getOrNull(i)?.requiredFrame ?: -1
        if (i == 0 || required < 0) codec.readPixels(bitmap, i) else codec.readPixels(bitmap, i, i - 1)
        return org.jetbrains.skia.Image.makeFromBitmap(bitmap).toComposeImageBitmap()
    }

    override fun close() {
        bitmap.close()
        codec.close()
    }
}

@Composable
actual fun LsAnimatedImage(bytes: ByteArray, modifier: Modifier, onReady: () -> Unit) {
    val frames = remember(bytes) { runCatching { SkiaFrames(bytes) }.getOrNull() } ?: return
    DisposableEffect(frames) { onDispose { frames.close() } }
    var image by remember(frames) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(frames) {
        var i = 0
        while (isActive) {
            val next = withContext(Dispatchers.Default) { runCatching { frames.frame(i) }.getOrNull() } ?: break
            if (image == null) onReady()
            image = next
            if (frames.count == 1) break
            delay(frames.durationMs(i))
            i = (i + 1) % frames.count
        }
    }
    image?.let { Image(it, null, modifier, contentScale = ContentScale.Crop) }
}
