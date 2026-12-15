package app.laststream.desktop

import app.laststream.player.desktopLibmpvLoadError
import java.time.Instant

/** Classes du lecteur bureau : leur chargement échoue si une dépendance manque au runtime (ex. module java.management). */
private val PLAYER_CLASSES = listOf(
    "app.laststream.player.mpv.MpvPlayerEngine",
    "app.laststream.player.mpv.SwVideoRenderer",
)

/**
 * Mode `--smoke` : aucune fenêtre. Charge les classes du lecteur et libmpv par le chemin normal, puis imprime une seule
 * ligne JSON sur stdout. Code 0 si les classes du lecteur se chargent, 1 sinon (libmpv absente ne fait pas échouer).
 * Le démarrage est mesuré depuis le démarrage du processus JVM, sans `java.lang.management` (absent de certains runtimes).
 */
internal fun runSmoke(mainStartNanos: Long, mainStartWallMs: Long): Int {
    val playerError = PLAYER_CLASSES.firstNotNullOfOrNull { name ->
        runCatching { Class.forName(name) }.exceptionOrNull()?.let { "$name : $it" }
    }
    val libmpv = desktopLibmpvLoadError() ?: "ok"
    val startupMs = startupMs(mainStartNanos, mainStartWallMs)
    val javaVersion = System.getProperty("java.version").orEmpty()
    println(
        """{"startupMs":$startupMs,"playerClassesOk":${playerError == null},""" +
            """"libmpv":"${jsonEscape(libmpv)}","javaVersion":"${jsonEscape(javaVersion)}"}""",
    )
    playerError?.let { System.err.println("Lecteur : classe non chargeable : $it") }
    return if (playerError == null) 0 else 1
}

/** Démarrage du processus jusqu'à `main` (horloge murale, car c'est celle du processus) puis jusqu'à maintenant (monotone). */
private fun startupMs(mainStartNanos: Long, mainStartWallMs: Long): Long {
    val sinceMainMs = (System.nanoTime() - mainStartNanos) / 1_000_000
    val jvmStartMs: Long? = ProcessHandle.current().info().startInstant().map(Instant::toEpochMilli).orElse(null)
    val beforeMainMs = jvmStartMs?.let { (mainStartWallMs - it).coerceAtLeast(0L) } ?: 0L
    return beforeMainMs + sinceMainMs
}

private fun jsonEscape(text: String): String = buildString {
    for (c in text) when {
        c == '"' -> append("\\\"")
        c == '\\' -> append("\\\\")
        c == '\n' -> append("\\n")
        c == '\r' -> append("\\r")
        c == '\t' -> append("\\t")
        c < ' ' -> append("\\u%04x".format(c.code))
        else -> append(c)
    }
}
