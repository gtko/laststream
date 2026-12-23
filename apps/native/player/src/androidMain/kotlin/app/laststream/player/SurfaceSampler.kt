package app.laststream.player

import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.Surface
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Image affichée relue directement sur la surface de la vidéo ([PixelCopy]) : quelques millisecondes, sans passer par une
 * capture JPEG de mpv, trop lente pour une analyse plusieurs fois par seconde. L'interface posée au-dessus n'y est pas.
 */
internal class SurfaceSampler(private val surface: Surface, private val width: Int, private val height: Int) {
    suspend fun sample(size: Int, videoWidth: Int, videoHeight: Int): IntArray? {
        val area = FrameSampling.videoArea(width, height, videoWidth, videoHeight) ?: return null
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        // Une surface détruite entre-temps lève une exception ou répond par un code d'erreur : pas d'image cette fois-ci.
        val ok = suspendCancellableCoroutine { next ->
            runCatching {
                PixelCopy.request(surface, Rect(area.left, area.top, area.right, area.bottom), bitmap, { next.resume(it == PixelCopy.SUCCESS) }, MAIN)
            }.onFailure { next.resume(false) }
        }
        if (!ok) return null
        return IntArray(size * size).also { bitmap.getPixels(it, 0, size, 0, 0, size, size) }
    }

    private companion object {
        val MAIN = Handler(Looper.getMainLooper())
    }
}
