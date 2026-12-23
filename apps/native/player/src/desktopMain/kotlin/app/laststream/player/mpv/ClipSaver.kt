package app.laststream.player.mpv

import app.laststream.player.PlayerFx
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Enregistrement fiable d'un extrait vidéo sur bureau (Windows / Linux / macOS) :
 * 1. Choisit un dossier valide (`Vidéos/Laststream`, `Videos/Laststream`, sinon `Téléchargements` / `Downloads`).
 * 2. Tente `dump-cache` via libmpv (instantané, sans réencodage, depuis le tampon).
 * 3. Si le passage n'est pas dans le tampon (fichier vide ou erreur mpv), tente un découpage `ffmpeg -c copy`
 *    quand l'adresse source et `ffmpeg` sont disponibles, sinon renvoie un message clair.
 */
internal object ClipSaver {
    private const val FFMPEG_TIMEOUT_SEC = 45L

    fun pickWritableDir(home: String): File {
        val preferred = ClipFolder.pick(home)
        if (ensureDir(preferred)) return preferred
        for (alt in listOf("Téléchargements", "Downloads")) {
            val candidate = File(File(home, alt), "Laststream")
            if (ensureDir(candidate)) return candidate
        }
        val fallback = File(home, "Laststream")
        ensureDir(fallback)
        return fallback
    }

    private fun ensureDir(dir: File): Boolean = (dir.isDirectory || dir.mkdirs()) && dir.canWrite()

    fun save(
        fromSec: Double,
        toSec: Double,
        name: String,
        home: String,
        dumpCache: (Double, Double, File) -> Pair<Int, String?>,
        sourcePath: () -> String? = { null },
        runFfmpeg: (String, Double, Double, File) -> Boolean = ::execFfmpeg,
    ): String {
        val start = fromSec.coerceAtLeast(0.0)
        val end = toSec.coerceAtLeast(0.0)
        require(end > start + 0.5) { "Plage d’extrait trop courte." }
        val dir = pickWritableDir(home)
        val file = File(dir, PlayerFx.clipFileName(name, end))
        val (err, mpvMsg) = dumpCache(start, end, file)
        if (err >= 0 && file.isFile && file.length() > 0) return file.absolutePath
        if (file.exists() && file.length() == 0L) file.delete()

        val src = sourcePath()?.takeIf { it.isNotBlank() }
        if (src != null && runFfmpeg(src, start, end - start, file) && file.isFile && file.length() > 0) {
            return file.absolutePath
        }
        if (file.exists() && file.length() == 0L) file.delete()
        val detail = mpvMsg?.takeIf { it.isNotBlank() }?.let { " ($it)" }.orEmpty()
        error("Extrait hors du tampon actuel$detail : lis ce passage quelques secondes puis réessaie.")
    }

    internal fun ffmpegCommand(source: String, startSec: Double, durationSec: Double, out: File): List<String> = listOf(
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-ss", PlayerFx.seconds(startSec),
        "-i", source,
        "-t", PlayerFx.seconds(durationSec),
        "-c", "copy",
        out.absolutePath,
    )

    private fun execFfmpeg(source: String, startSec: Double, durationSec: Double, out: File): Boolean = runCatching {
        val proc = ProcessBuilder(ffmpegCommand(source, startSec, durationSec, out))
            .redirectErrorStream(true)
            .start()
        val finished = proc.waitFor(FFMPEG_TIMEOUT_SEC, TimeUnit.SECONDS)
        if (!finished) { proc.destroyForcibly(); false } else proc.exitValue() == 0
    }.getOrDefault(false)
}
