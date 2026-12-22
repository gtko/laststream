package app.laststream.core.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import app.laststream.core.model.faces.Pixels
import java.io.File
import java.security.MessageDigest
import java.util.zip.Inflater

/**
 * Reconnaissance des visages sur Android : modèles et `libonnxruntime.so` (26 à 36 Mo selon l'ABI) téléchargés au premier
 * usage dans le cache de l'app, jamais dans l'APK. L'APK ne garde que les classes Java d'ONNX Runtime et sa petite
 * bibliothèque JNI (0,1 Mo) : celle-ci dépend de `libonnxruntime.so`, chargée d'abord ici par son chemin, que l'éditeur de
 * liens d'Android retrouve ensuite par son nom (soname) quand ONNX Runtime charge sa bibliothèque JNI.
 */
class AndroidFaceRuntime(private val dir: File, override val archive: NativeArchive) : FaceRuntime {
    override val files: DownloadStore = AndroidDownloadStore(dir)

    override fun sha256(name: String): String? {
        val f = File(dir, name)
        if (!f.isFile) return null
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    override fun rename(from: String, to: String): Boolean = File(dir, from).renameTo(File(dir, to))

    override fun inflater(): Inflate = object : Inflate {
        private val inflater = Inflater(true)
        private val buf = ByteArray(64 * 1024)

        override fun push(input: ByteArray, len: Int, out: (ByteArray, Int) -> Unit) {
            inflater.setInput(input, 0, len)
            while (!inflater.needsInput() && !inflater.finished()) {
                val n = inflater.inflate(buf)
                if (n > 0) out(buf, n) else if (inflater.needsDictionary()) error("zip_dictionary") else break
            }
        }

        override fun end() = inflater.end()
    }

    override fun decode(bytes: ByteArray, maxWidth: Int): Pixels? = runCatching {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxWidth) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
        val scaled = if (bmp.width > maxWidth) Bitmap.createScaledBitmap(bmp, maxWidth, maxOf(1, bmp.height * maxWidth / bmp.width), true) else bmp
        val px = IntArray(scaled.width * scaled.height)
        scaled.getPixels(px, 0, scaled.width, 0, 0, scaled.width, scaled.height)
        val out = Pixels(scaled.width, scaled.height, px)
        if (scaled !== bmp) scaled.recycle()
        bmp.recycle()
        out
    }.getOrNull()

    override fun open(detector: String, recognizer: String): FaceNets {
        loadNative(File(dir, "libonnxruntime.so"))
        return OrtFaceNets(detector, recognizer)
    }

    override fun openChars(dino: String, heads: String): CharNets {
        loadNative(File(dir, "libonnxruntime.so"))
        return OrtCharNets(dino, heads)
    }

    override fun openImage(path: String): ImageNet {
        loadNative(File(dir, "libonnxruntime.so"))
        return OrtImageNet(path)
    }

    private companion object {
        @Volatile var loaded = false

        @Synchronized
        fun loadNative(lib: File) {
            if (loaded) return
            System.load(lib.absolutePath)
            loaded = true
        }
    }
}

actual fun platformFaceRuntime(context: Any?): FaceRuntime? {
    val ctx = context as? Context ?: return null
    val abi = FaceModels.androidAbi(ctx.applicationInfo.nativeLibraryDir.orEmpty()) ?: return null
    val archive = FaceModels.androidArchive(abi) ?: return null
    return AndroidFaceRuntime(File(ctx.cacheDir, "faces"), archive)
}
