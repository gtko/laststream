package app.laststream.player

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.time.Duration

/**
 * Bandes-annonces YouTube au bureau sans rien installer à la main : quand yt-dlp n'est pas dans le PATH, l'app récupère
 * l'exécutable officiel de sa dernière version publiée sur GitHub (gratuit, téléchargé une fois puis rafraîchi toutes
 * les deux semaines, somme SHA-256 de la publication vérifiée) dans son dossier d'outils. Le flux vidéo est ensuite lu
 * directement par mpv depuis YouTube : aucun relais. Logique pure (choix du fichier, dossier, somme, fraîcheur) testée ;
 * le téléchargement passe par [fetch], remplaçable.
 */
internal class YtDlpProvision(
    private val dir: File?,
    private val asset: String?,
    private val fetch: (String) -> ByteArray?,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private val lock = Mutex()

    /** Exécutable géré par l'app (peut ne pas encore exister). */
    val file: File? get() = if (dir != null && asset != null) File(dir, if (asset.endsWith(".exe")) "yt-dlp.exe" else "yt-dlp") else null

    /** Un téléchargement est possible sur ce système. */
    val possible: Boolean get() = file != null

    /** Chemin de l'exécutable géré s'il est déjà là. */
    fun ready(): String? = file?.takeIf { it.isFile && it.length() > 0 }?.absolutePath

    /**
     * Exécutable prêt (téléchargé si absent, rafraîchi s'il est trop vieux, l'ancien restant en place en cas d'échec),
     * ou null si rien n'a pu être obtenu.
     */
    suspend fun ensure(): String? = lock.withLock {
        val f = file ?: return null
        val current = ready()
        if (current != null && !stale(f.lastModified(), nowMs())) return current
        withContext(Dispatchers.IO) { runCatching { download(f) }.getOrNull() } ?: current
    }

    private fun download(target: File): String? {
        val name = asset ?: return null
        val sums = fetch(RELEASE + SUMS)?.decodeToString() ?: return null
        val expected = checksum(sums, name) ?: return null
        val bytes = fetch(RELEASE + name) ?: return null
        if (sha256(bytes) != expected) return null
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, target.name + ".part")
        tmp.writeBytes(bytes)
        tmp.setExecutable(true, false)
        Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        target.setLastModified(nowMs())
        return target.absolutePath
    }

    companion object {
        const val RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/"
        const val SUMS = "SHA2-256SUMS"

        /** Version gardée deux semaines : YouTube change souvent, une vieille version finit par échouer. */
        const val MAX_AGE_MS = 14L * 24 * 3600 * 1000

        /** Désactivé par `-Dlaststream.ytdlp.provision=off` (tests, installations sans réseau). */
        const val PROPERTY = "laststream.ytdlp.provision"

        /** Fichier publié pour ce système, null si aucun. */
        fun assetFor(os: String, arch: String): String? {
            val o = os.lowercase()
            val arm = arch.lowercase().let { it == "aarch64" || it == "arm64" }
            return when {
                o.startsWith("windows") -> "yt-dlp.exe"
                o.startsWith("mac") -> "yt-dlp_macos"
                o.startsWith("linux") -> if (arm) "yt-dlp_linux_aarch64" else "yt-dlp_linux"
                else -> null
            }
        }

        /** Dossier d'outils : `%LOCALAPPDATA%\Laststream\tools`, `~/Library/Caches/Laststream/tools`, `~/.cache/laststream/tools`. */
        fun toolsDir(os: String, localAppData: String?, xdgCache: String?, home: String): File {
            val o = os.lowercase()
            val base = when {
                o.startsWith("windows") -> localAppData?.let { File(it, "Laststream") } ?: File(home, "AppData/Local/Laststream")
                o.startsWith("mac") -> File(home, "Library/Caches/Laststream")
                else -> File(xdgCache?.takeIf { it.isNotBlank() } ?: "$home/.cache", "laststream")
            }
            return File(base, "tools")
        }

        /** Somme attendue de [asset] dans le fichier SHA2-256SUMS (`<somme>  <nom>` par ligne). */
        fun checksum(sums: String, asset: String): String? = sums.lineSequence()
            .map { it.trim().split(Regex("\\s+")) }
            .firstOrNull { it.size == 2 && it[1].removePrefix("*") == asset }
            ?.first()?.lowercase()?.takeIf { it.length == 64 }

        fun stale(modifiedMs: Long, nowMs: Long): Boolean = nowMs - modifiedMs > MAX_AGE_MS

        fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        private val http by lazy { HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).connectTimeout(Duration.ofSeconds(15)).build() }

        /** GET HTTPS, corps si 200. */
        fun httpGet(url: String): ByteArray? {
            val req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(2)).GET().build()
            val res = http.send(req, HttpResponse.BodyHandlers.ofByteArray())
            return res.body().takeIf { res.statusCode() == 200 }
        }

        /** Instance de l'app. */
        val app: YtDlpProvision by lazy {
            val os = System.getProperty("os.name").orEmpty()
            val off = System.getProperty(PROPERTY) == "off"
            YtDlpProvision(
                dir = if (off) null else toolsDir(os, System.getenv("LOCALAPPDATA"), System.getenv("XDG_CACHE_HOME"), System.getProperty("user.home").orEmpty()),
                asset = assetFor(os, System.getProperty("os.arch").orEmpty()),
                fetch = ::httpGet,
            )
        }
    }
}
