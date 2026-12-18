package app.laststream.player

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import javax.imageio.ImageIO

actual fun createFaceDetector(): FaceDetector = DesktopFaceDetector

actual fun createFaceRecognizer(): FaceRecognizer = LocalFaceRecognizer()

private object DesktopFaceDetector : FaceDetector {
    override suspend fun detect(frame: VideoFrame): List<DetectedRegion> = withContext(Dispatchers.Default) {
        if (frame.jpeg.isEmpty()) return@withContext emptyList()
        val img = runCatching { ImageIO.read(ByteArrayInputStream(frame.jpeg)) }.getOrNull() ?: return@withContext emptyList()
        PicoFaceDetector.detect(img)
    }
}
