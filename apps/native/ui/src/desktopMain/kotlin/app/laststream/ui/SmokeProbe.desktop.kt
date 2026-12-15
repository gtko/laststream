package app.laststream.ui

import app.laststream.player.desktopLibmpvLoadError

/**
 * Sonde du mode `--smoke` du bureau (desktopApp, Smoke.kt). Vit dans :ui, qui dépend déjà de :player : desktopApp ne
 * dépend ainsi que de :ui (la garde concept 1 refuse une flèche desktopApp -> player).
 */
object SmokeProbe {
    /** Classes du lecteur : leur chargement échoue si une dépendance manque au runtime. */
    val PLAYER_CLASSES: List<String> = listOf(
        "app.laststream.player.mpv.MpvPlayerEngine",
        "app.laststream.player.mpv.SwVideoRenderer",
    )

    /** Modules JDK demandés par l'app bureau : absents du runtime, le lecteur échoue à l'exécution sans erreur de compilation. */
    val REQUIRED_MODULES: List<String> = listOf(
        "java.management",
        "java.desktop",
        "java.logging",
        "java.prefs",
        "java.xml",
        "jdk.unsupported",
    )

    /** Première classe du lecteur qui ne se charge pas, avec son erreur ; null si toutes se chargent. */
    fun playerClassError(): String? = PLAYER_CLASSES.firstNotNullOfOrNull { name ->
        runCatching { Class.forName(name) }.exceptionOrNull()?.let { "$name : $it" }
    }

    /** Erreur de chargement de libmpv ; null si elle est chargeable. */
    fun libmpvError(): String? = desktopLibmpvLoadError()

    /** Modules de [REQUIRED_MODULES] absents du runtime courant (couche de modules de démarrage). */
    fun missingRuntimeModules(): List<String> {
        val boot = ModuleLayer.boot()
        return missingModules(REQUIRED_MODULES) { boot.findModule(it).isPresent }
    }

    /** Les modules de [required] pour lesquels [isPresent] est faux, dans l'ordre de [required]. */
    fun missingModules(required: List<String>, isPresent: (String) -> Boolean): List<String> = required.filterNot(isPresent)

    /** Vrai si les classes du lecteur se chargent et qu'aucun module requis ne manque. */
    fun playerClassesOk(classError: String?, missing: List<String>): Boolean = classError == null && missing.isEmpty()
}
