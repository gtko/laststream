package app.laststream.core.data

import app.laststream.core.model.faces.Pixels
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.zip.Inflater
import javax.imageio.ImageIO

/**
 * Reconnaissance des visages sur le bureau : modèles et fichiers natifs d'ONNX Runtime dans
 * `%LOCALAPPDATA%\Laststream\Cache\faces` (Windows) ou `~/.laststream/cache/faces`. Le paquet de l'app n'embarque que les
 * classes Java d'ONNX Runtime (0,2 Mo) ; la bibliothèque native de la machine est tirée de l'archive officielle au premier
 * usage, puis chargée par `onnxruntime.native.path`.
 */
class DesktopFaceRuntime(private val dir: File, override val archive: NativeArchive?) : FaceRuntime {
    override val files: DownloadStore = FileDownloadStore(dir)

    override fun sha256(name: String): String? = sha256Of(File(dir, name))

    override fun rename(from: String, to: String): Boolean = runCatching {
        Files.move(File(dir, from).toPath(), File(dir, to).toPath(), StandardCopyOption.REPLACE_EXISTING)
        true
    }.getOrDefault(false)

    override fun inflater(): Inflate = JvmInflate()

    override fun decode(bytes: ByteArray, maxWidth: Int): Pixels? = runCatching {
        val img = ImageIO.read(ByteArrayInputStream(bytes)) ?: return null
        val scaled = scaledToWidth(img, maxWidth)
        val w = scaled.width
        val h = scaled.height
        Pixels(w, h, scaled.getRGB(0, 0, w, h, null, 0, w))
    }.getOrNull()

    override fun open(detector: String, recognizer: String): FaceNets {
        // Classes seules dans le paquet : la bibliothèque native téléchargée est chargée depuis le cache.
        if (archive != null) System.setProperty(NATIVE_PATH, dir.absolutePath)
        return OrtFaceNets(detector, recognizer)
    }

    override fun openChars(dino: String, heads: String): CharNets {
        if (archive != null) System.setProperty(NATIVE_PATH, dir.absolutePath)
        return OrtCharNets(dino, heads)
    }

    override fun openImage(path: String): ImageNet {
        if (archive != null) System.setProperty(NATIVE_PATH, dir.absolutePath)
        return OrtImageNet(path)
    }

    companion object {
        private const val NATIVE_PATH = "onnxruntime.native.path"

        /** Dossier du cache des modèles. */
        fun defaultDir(
            osName: String = System.getProperty("os.name").orEmpty(),
            localAppData: String? = System.getenv("LOCALAPPDATA"),
            home: String = System.getProperty("user.home").orEmpty(),
        ): File =
            if (osName.startsWith("Windows", ignoreCase = true) && !localAppData.isNullOrBlank()) File(File(File(localAppData, "Laststream"), "Cache"), "faces")
            else File(File(File(home, ".laststream"), "cache"), "faces")

        /**
         * Moteur de cette machine, null si ONNX Runtime n'existe pas pour elle. Bibliothèque native déjà dans les classes
         * (tests, jar complet) : rien à télécharger.
         */
        fun create(
            dir: File = defaultDir(),
            osName: String = System.getProperty("os.name").orEmpty(),
            osArch: String = System.getProperty("os.arch").orEmpty(),
        ): DesktopFaceRuntime? {
            val platform = FaceModels.desktopPlatform(osName, osArch) ?: return null
            val archive = FaceModels.desktopArchive(platform) ?: return null
            val bundled = archive.entries.all { DesktopFaceRuntime::class.java.getResource("/${it.entry}") != null }
            return DesktopFaceRuntime(dir, if (bundled) null else archive)
        }
    }
}

actual fun platformFaceRuntime(context: Any?): FaceRuntime? = runCatching { DesktopFaceRuntime.create() }.getOrNull()

/** Empreinte SHA-256 d'un fichier, null s'il n'existe pas. */
internal fun sha256Of(f: File): String? {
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

/** « deflate » brut (fichiers d'un zip). */
internal class JvmInflate : Inflate {
    private val inflater = Inflater(true)
    private val out = ByteArray(64 * 1024)

    override fun push(input: ByteArray, len: Int, out: (ByteArray, Int) -> Unit) {
        inflater.setInput(input, 0, len)
        while (!inflater.needsInput() && !inflater.finished()) {
            val n = inflater.inflate(this.out)
            if (n > 0) out(this.out, n) else if (inflater.needsDictionary()) error("zip_dictionary") else break
        }
    }

    override fun end() = inflater.end()
}

private fun scaledToWidth(img: BufferedImage, maxWidth: Int): BufferedImage {
    val w = if (img.width > maxWidth) maxWidth else img.width
    val h = if (img.width > maxWidth) maxOf(1, (img.height.toLong() * maxWidth / img.width).toInt()) else img.height
    if (w == img.width && img.type == BufferedImage.TYPE_INT_RGB) return img
    val out = BufferedImage(w, h, BufferedImage.TYPE_INT_RGB)
    val g = out.createGraphics()
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
    g.drawImage(img, 0, 0, w, h, null)
    g.dispose()
    return out
}
