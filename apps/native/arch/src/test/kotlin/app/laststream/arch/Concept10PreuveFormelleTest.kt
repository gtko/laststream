package app.laststream.arch

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Concept 10 — Preuve formelle : chaque modèle TLA+ de apps/native/spec/<dossier>/<Nom>.tla
 * - a sa configuration TLC <Nom>.cfg (exploré en CI par scripts/arch/formal-check.mjs apps/native/spec) ;
 * - déclare le nombre d'états atteignables (`\* Reachable: N`), que TLC doit retrouver exactement ;
 * - a un test de conformité du code (commentaire « @spec <Nom> ») qui rejoue ses états et transitions sur le vrai code
 *   Kotlin et retrouve les mêmes N états.
 * Le nombre de modèles et d'invariants prouvés ne peut pas baisser.
 */
class Concept10PreuveFormelleTest {
    private val specRoot = File(Native.root, "spec")

    private fun specs(): List<File> = specRoot.listFiles().orEmpty().filter { it.isDirectory }
        .flatMap { d -> d.listFiles().orEmpty().filter { it.extension == "tla" } }.sortedBy { it.path }

    @Test
    fun `concept 10 (preuve formelle) - chaque modèle a sa config TLC et un test de conformité`() {
        val problems = mutableListOf<String>()
        var invariants = 0
        for (tla in specs()) {
            val name = tla.nameWithoutExtension
            val cfg = File(tla.parentFile, "$name.cfg")
            if (!cfg.isFile) problems += "${Native.repoPath(tla)} : pas de $name.cfg"
            else {
                val block = Regex("""INVARIANTS?\s+([\s\S]*?)(?:\n[A-Z_]+\b|$)""").find(cfg.readText())?.groupValues?.get(1).orEmpty()
                invariants += block.split(Regex("""\s+""")).count { Regex("""^[A-Za-z]\w*$""").matches(it) }
            }
            if (!Regex("""\\\*\s*Reachable:\s*\d+""").containsMatchIn(tla.readText())) problems += "${Native.repoPath(tla)} : pas de « \\* Reachable: N »"
            if (Sources.tests.none { Regex("""@spec\s+$name\b""").containsMatchIn(it.text) }) problems += "${Native.repoPath(tla)} : aucun test « @spec $name »"
        }
        assertEquals(emptyList(), problems, problems.joinToString("\n"))
        Baselines.floor("native-formal-models", specs().size, "Modèles formels TLA+ natifs")
        Baselines.floor("native-formal-invariants", invariants, "Invariants natifs prouvés par TLC")
    }
}
