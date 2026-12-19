package app.laststream.ui.design

import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.nio.ByteBuffer

/** Android 9+ : `AnimatedImageDrawable` (GIF, WebP animé) décodé et joué par le système ; avant Android 9, rien (la couverture reste). */
@Composable
actual fun LsAnimatedImage(bytes: ByteArray, modifier: Modifier, onReady: () -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    var drawable by remember(bytes) { mutableStateOf<Drawable?>(null) }
    LaunchedEffect(bytes) {
        drawable = withContext(Dispatchers.Default) {
            runCatching { ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) }.getOrNull()
        }
        (drawable as? AnimatedImageDrawable)?.start()
        if (drawable != null) onReady()
    }
    DisposableEffect(bytes) { onDispose { (drawable as? AnimatedImageDrawable)?.stop() } }
    val d = drawable ?: return
    var tick by remember(d) { mutableLongStateOf(0L) }
    LaunchedEffect(d) { while (isActive) withFrameMillis { tick = it } }
    Canvas(modifier) {
        if (tick < 0L) return@Canvas // lu pour redessiner à chaque image de l’animation
        val w = d.intrinsicWidth.coerceAtLeast(1)
        val h = d.intrinsicHeight.coerceAtLeast(1)
        val scale = maxOf(size.width / w, size.height / h)
        val dw = (w * scale).toInt()
        val dh = (h * scale).toInt()
        val left = ((size.width - dw) / 2).toInt()
        val top = ((size.height - dh) / 2).toInt()
        d.setBounds(left, top, left + dw, top + dh)
        drawIntoCanvas { c ->
            c.nativeCanvas.save()
            c.nativeCanvas.clipRect(0f, 0f, size.width, size.height)
            d.draw(c.nativeCanvas)
            c.nativeCanvas.restore()
        }
    }
}
