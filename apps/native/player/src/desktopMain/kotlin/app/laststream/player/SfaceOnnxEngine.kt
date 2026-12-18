package app.laststream.player

import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLClassLoader
import java.nio.FloatBuffer
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import kotlin.math.sqrt

/**
 * Moteur d'empreintes faciales SFace (128 dimensions, OpenCV Zoo, Apache-2.0) : même modèle neuronal que la
 * version Tauri (`apps/web/src/faces/sface.ts`). Téléchargé à la demande au premier usage dans le cache
 * utilisateur (0 octet ajouté au paquet de l'application) puis exécuté localement via ONNX Runtime.
 */
internal object SfaceOnnxEngine {
    private const val INPUT_SIZE = 112
    private const val ORT_URL =
        "https://repo1.maven.org/maven2/com/microsoft/onnxruntime/onnxruntime/1.20.0/onnxruntime-1.20.0.jar"
    private const val MODEL_URL =
        "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec_int8.onnx"
    private const val ORT_FILE = "onnxruntime-1.20.0.jar"
    private const val MODEL_FILE = "sface_2021dec_int8.onnx"
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 60_000

    private class LoadedRuntime(
        val env: Any,
        val session: Any,
        val inputName: String,
        val createTensor: java.lang.reflect.Method,
        val runSession: java.lang.reflect.Method,
    )

    @Volatile
    private var runtime: LoadedRuntime? = null
    private val initLock = Any()
    private val runLock = Any()

    /** Calcule l'empreinte SFace (128 valeurs L2-normalisées, moyennée avec son reflet horizontal). */
    fun embed(img: BufferedImage, region: DetectedRegion): FloatArray? {
        val rt = ensureLoaded() ?: return null
        val a = runOnce(rt, toBgrPlanar(img, region, mirror = false)) ?: return null
        val b = runOnce(rt, toBgrPlanar(img, region, mirror = true)) ?: return null
        val out = FloatArray(a.size) { i -> a[i] + b[i] }
        l2Normalize(out)
        return out
    }

    private fun ensureLoaded(): LoadedRuntime? {
        runtime?.let { return it }
        synchronized(initLock) {
            runtime?.let { return it }
            val dir = cacheDirectory()
            val jar = ensureFile(File(dir, ORT_FILE), ORT_URL) ?: return null
            val model = ensureFile(File(dir, MODEL_FILE), MODEL_URL) ?: return null
            val loaded = runCatching { loadRuntime(jar, model) }.getOrNull() ?: return null
            runtime = loaded
            return loaded
        }
    }

    private fun loadRuntime(jar: File, model: File): LoadedRuntime {
        val loader = URLClassLoader(arrayOf(jar.toURI().toURL()), SfaceOnnxEngine::class.java.classLoader)
        val envClass = loader.loadClass("ai.onnxruntime.OrtEnvironment")
        val logClass = loader.loadClass("ai.onnxruntime.OrtLoggingLevel")
        val tensorClass = loader.loadClass("ai.onnxruntime.OnnxTensor")
        val errLevel = logClass.enumConstants.first { it.toString() == "ORT_LOGGING_LEVEL_ERROR" }
        val env = envClass.getMethod("getEnvironment", logClass, String::class.java).invoke(null, errLevel, "laststream")
        val session = envClass.getMethod("createSession", String::class.java).invoke(env, model.absolutePath)
        val inputNames = session.javaClass.getMethod("getInputNames").invoke(session) as Set<*>
        val inputName = inputNames.first().toString()
        val createTensor = tensorClass.getMethod(
            "createTensor",
            envClass,
            FloatBuffer::class.java,
            LongArray::class.java,
        )
        val runSession = session.javaClass.getMethod("run", Map::class.java)
        return LoadedRuntime(env, session, inputName, createTensor, runSession)
    }

    private fun runOnce(rt: LoadedRuntime, bgrPlanar: FloatArray): FloatArray? = synchronized(runLock) {
        var tensor: AutoCloseable? = null
        var result: AutoCloseable? = null
        try {
            val shape = longArrayOf(1L, 3L, INPUT_SIZE.toLong(), INPUT_SIZE.toLong())
            tensor = rt.createTensor.invoke(null, rt.env, FloatBuffer.wrap(bgrPlanar), shape) as AutoCloseable
            result = rt.runSession.invoke(rt.session, mapOf(rt.inputName to tensor)) as AutoCloseable
            val outVal = result.javaClass.getMethod("get", Int::class.javaPrimitiveType).invoke(result, 0)
            val buf = outVal.javaClass.getMethod("getFloatBuffer").invoke(outVal) as FloatBuffer
            val vec = FloatArray(buf.remaining())
            buf.get(vec)
            l2Normalize(vec)
            vec
        } catch (_: Throwable) {
            null
        } finally {
            closeQuietly(result)
            closeQuietly(tensor)
        }
    }

    internal fun closeQuietly(resource: AutoCloseable?) {
        try {
            resource?.close()
        } catch (_: Throwable) {
            // Ignoré à la fermeture des tenseurs natifs.
        }
    }

    /** Recadre le visage en 112×112 BGR planaire (0..255), format exact d'entrée de SFace. */
    internal fun toBgrPlanar(img: BufferedImage, r: DetectedRegion, mirror: Boolean): FloatArray {
        val crop = cropAndScale(img, r, mirror)
        val n = INPUT_SIZE * INPUT_SIZE
        val out = FloatArray(3 * n)
        for (y in 0 until INPUT_SIZE) {
            val row = y * INPUT_SIZE
            for (x in 0 until INPUT_SIZE) {
                val rgb = crop.getRGB(x, y)
                val idx = row + x
                out[idx] = (rgb and 0xFF).toFloat()
                out[n + idx] = ((rgb ushr 8) and 0xFF).toFloat()
                out[2 * n + idx] = ((rgb ushr 16) and 0xFF).toFloat()
            }
        }
        return out
    }

    private fun cropAndScale(img: BufferedImage, r: DetectedRegion, mirror: Boolean): BufferedImage {
        val iw = img.width
        val ih = img.height
        val sx1 = ((r.x - r.w * 0.05f) * iw).toInt().coerceIn(0, iw - 1)
        val sy1 = ((r.y - r.h * 0.05f) * ih).toInt().coerceIn(0, ih - 1)
        val sx2 = ((r.x + r.w * 1.05f) * iw).toInt().coerceIn(sx1 + 1, iw)
        val sy2 = ((r.y + r.h * 1.05f) * ih).toInt().coerceIn(sy1 + 1, ih)
        val out = BufferedImage(INPUT_SIZE, INPUT_SIZE, BufferedImage.TYPE_INT_RGB)
        val g = out.createGraphics()
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            val dx1 = if (mirror) INPUT_SIZE else 0
            val dx2 = if (mirror) 0 else INPUT_SIZE
            val dy1 = if (r.upsideDown) INPUT_SIZE else 0
            val dy2 = if (r.upsideDown) 0 else INPUT_SIZE
            g.drawImage(img, dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2, null)
        } finally {
            g.dispose()
        }
        return out
    }

    internal fun l2Normalize(v: FloatArray) {
        var norm = 0f
        for (x in v) norm += x * x
        if (norm <= 1e-12f) return
        val inv = 1f / sqrt(norm)
        for (i in v.indices) v[i] *= inv
    }

    internal fun cacheDirectory(): File {
        val localApp = System.getenv("LOCALAPPDATA")?.takeIf { it.isNotBlank() }
        val base = if (localApp != null) {
            File(localApp, "Laststream Natif/models")
        } else {
            File(System.getProperty("user.home", "."), ".cache/laststream/models")
        }
        base.mkdirs()
        return base
    }

    internal fun ensureFile(target: File, url: String): File? {
        if (target.isFile && target.length() > 1024L) return target
        val tmp = File(target.parentFile, "${target.name}.part")
        return runCatching {
            downloadWithRedirects(url, tmp)
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            target
        }.getOrElse {
            tmp.delete()
            null
        }
    }

    private fun downloadWithRedirects(url: String, dest: File) {
        var current = url
        repeat(5) {
            val conn = (URI(current).toURL().openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                setRequestProperty("User-Agent", "Laststream")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val loc = conn.getHeaderField("Location") ?: error("redirect-missing-location")
                    current = URI(current).resolve(loc).toString()
                    return@repeat
                }
                if (code !in 200..299) error("http-$code")
                conn.inputStream.use { input -> dest.outputStream().use { input.copyTo(it) } }
                return
            } finally {
                conn.disconnect()
            }
        }
        error("too-many-redirects")
    }
}
