package app.laststream.arch

import kotlin.test.Test

/**
 * Concept 1 — DDD : chaque module et chaque domaine (module + premier sous-paquet : core.api, ui.screens…) ne dépend que
 * de ce qui est autorisé.
 * - règles de modules : core sans Compose ni plateforme, player sans ui, ui sans réseau et seulement via `PlayerEngine` ;
 * - carte des flèches entre domaines figée (« native-domain-dependencies ») : une nouvelle flèche échoue ;
 * - aucun cycle entre domaines (Tarjan, « native-domain-cycles »).
 * Les points d'entrée (androidApp, desktopApp) composent l'app : ils importent ce qu'ils veulent.
 */
class Concept1DddTest {
    private val prefix = "app.laststream."

    /** Imports interdits par module (préfixes), avec la raison. */
    private val moduleRules: Map<String, List<Pair<String, String>>> = mapOf(
        "core" to listOf(
            "app.laststream.player" to "core ne connaît pas le lecteur",
            "app.laststream.ui" to "core ne connaît pas l'interface",
            "androidx.compose" to "core sans Compose",
            "org.jetbrains.compose" to "core sans Compose",
            "androidx." to "core sans dépendance Android (sauf adaptateurs androidMain)",
            "android." to "core sans dépendance Android (sauf adaptateurs androidMain)",
        ),
        "player" to listOf(
            "app.laststream.ui" to "le lecteur ne connaît pas l'interface",
            "io.ktor" to "le lecteur ne parle pas à l'API",
            "app.laststream.core.api" to "le lecteur ne parle pas à l'API",
            "app.laststream.core.data" to "le lecteur ne parle pas à l'API",
        ),
        "ui" to listOf(
            "io.ktor" to "l'interface ne parle pas au réseau (passer par les dépôts de core.repo)",
            "okhttp3" to "l'interface ne parle pas au réseau",
            "java.net" to "l'interface ne parle pas au réseau",
            "app.laststream.core.api.ApiClient" to "l'interface ne parle pas au client HTTP (passer par core.repo)",
            "app.laststream.core.api.HttpEngine" to "l'interface ne parle pas au client HTTP (passer par core.repo)",
            "app.laststream.core.api.SessionStore" to "l'interface ne lit pas la session HTTP (passer par core.repo)",
            "app.laststream.core.api.ResponseCache" to "l'interface ne parle pas au client HTTP (passer par core.repo)",
            "app.laststream.core.data" to "l'interface ne connaît pas les implémentations des dépôts",
            "app.laststream.player.mpv" to "l'interface ne voit le lecteur que par PlayerEngine",
            "com.sun.jna" to "l'interface ne voit le lecteur que par PlayerEngine",
            "dev.jdtech.mpv" to "l'interface ne voit le lecteur que par PlayerEngine",
        ),
    )

    /** Les adaptateurs de plateforme de core (androidMain) peuvent utiliser Android. */
    private fun allowed(src: Source, import: String): Boolean =
        src.module == "core" && src.sourceSet == "androidMain" && (import.startsWith("android.") || import.startsWith("androidx."))

    @Test
    fun `concept 1 (DDD) - règles de dépendance entre modules`() {
        val violations = Sources.main.flatMap { src ->
            val rules = moduleRules[src.module].orEmpty()
            src.imports.flatMap { imp ->
                rules.filter { (p, _) -> imp.startsWith(p) && !allowed(src, imp) }.map { (_, why) -> "${src.path} :: $imp ($why)" }
            }
        }
        Baselines.list("native-module-violations", "Dépendances interdites entre modules", violations)
    }

    /** Domaine d'un paquet : module + premier sous-paquet (`core.api`, `ui.screens`, `player`). */
    private fun domainOf(pkg: String): String? {
        if (!pkg.startsWith(prefix)) return null
        val parts = pkg.removePrefix(prefix).split('.')
        return if (parts.size >= 2) "${parts[0]}.${parts[1]}" else parts[0]
    }

    private val knownPackages: Set<String> by lazy { Sources.all.map { it.pkg }.toSet() }

    /** Paquet visé par un import (`a.b.Classe.membre` → `a.b`, `a.b.*` → `a.b`, `a.b.fonction` → `a.b`). */
    private fun packageOf(import: String): String {
        val name = import.removeSuffix(".*")
        if (name in knownPackages) return name
        val parts = name.split('.')
        val firstUpper = parts.indexOfFirst { it.firstOrNull()?.isUpperCase() == true }
        return if (firstUpper >= 0) parts.take(firstUpper).joinToString(".") else parts.dropLast(1).joinToString(".")
    }

    private fun domainGraph(): Map<String, Set<String>> {
        val graph = sortedMapOf<String, MutableSet<String>>()
        for (src in Sources.main.filter { it.module in setOf("core", "player", "ui") }) {
            val from = domainOf(src.pkg) ?: continue
            graph.getOrPut(from) { sortedSetOf() }
            for (imp in src.imports) {
                val to = domainOf(packageOf(imp)) ?: continue
                if (to != from) graph.getValue(from) += to
            }
        }
        return graph
    }

    @Test
    fun `concept 1 (DDD) - carte des dépendances entre domaines figée`() {
        val arrows = domainGraph().flatMap { (from, tos) -> tos.map { "$from -> $it" } }
        Baselines.list("native-domain-dependencies", "Flèches entre domaines (nouvelle flèche = nouvelle dépendance à justifier)", arrows)
    }

    @Test
    fun `concept 1 (DDD) - aucun cycle entre domaines`() {
        val cycles = findCycles(domainGraph()).map { it.joinToString(" <-> ") }
        Baselines.list("native-domain-cycles", "Cycles entre domaines (à casser)", cycles)
    }
}
