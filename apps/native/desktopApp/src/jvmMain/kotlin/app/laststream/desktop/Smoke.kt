package app.laststream.desktop

import app.laststream.ui.SmokeProbe
import java.time.Instant

/**
 * Mode `--smoke` : aucune fenêtre. Charge les classes du lecteur et libmpv par le chemin normal (sonde SmokeProbe de
 * :ui), vérifie les modules JDK requis, puis imprime une seule ligne JSON sur stdout. Code 0 si le lecteur est
 * utilisable (classes chargées et aucun module manquant), 1 sinon (libmpv absente ne fait pas échouer).
 * Le démarrage est mesuré depuis le démarrage du processus JVM, sans `java.lang.management` (absent de certains runtimes).
 */
internal fun runSmoke(mainStartNanos: Long, mainStartWallMs: Long): Int {
    val playerError = SmokeProbe.playerClassError()
    val missing = SmokeProbe.missingRuntimeModules()
    val playerOk = SmokeProbe.playerClassesOk(playerError, missing)
    val libmpv = SmokeProbe.libmpvError() ?: "ok"
    val startupMs = startupMs(mainStartNanos, mainStartWallMs)
    val javaVersion = System.getProperty("java.version").orEmpty()
    val missingJson = missing.joinToString(separator = ",", prefix = "[", postfix = "]") { "\"${jsonEscape(it)}\"" }
    println(
        """{"startupMs":$startupMs,"playerClassesOk":$playerOk,"missingModules":$missingJson,""" +
            """"libmpv":"${jsonEscape(libmpv)}","javaVersion":"${jsonEscape(javaVersion)}"}""",
    )
    playerError?.let { System.err.println("Lecteur : classe non chargeable : $it") }
    if (missing.isNotEmpty()) System.err.println("Runtime : modules absents : ${missing.joinToString()}")
    return if (playerOk) 0 else 1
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
