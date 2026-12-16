package app.laststream.arch

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.assertTrue
import kotlin.test.fail

// Socle commun des gardes : sources Kotlin de l'app, retrait des commentaires et chaînes, cliquets de config/baselines.json.
// Mêmes règles que scripts/arch/repo.mjs : une liste d'exceptions est comparée EXACTEMENT (nouvelle exception = échec,
// exception disparue = la retirer) ; un plafond ne peut pas monter ; un plancher ne peut pas baisser.

object Native {
    val root: File = File(requireNotNull(System.getProperty("native.root")) { "propriété native.root absente" })
    val repoRoot: File = root.parentFile.parentFile
    const val PREFIX = "apps/native/"

    /** Chemin relatif au dépôt (format des entrées de baselines.json, suivi des `git mv` par ratchet-shrink-only.mjs). */
    fun repoPath(file: File): String = PREFIX + file.relativeTo(root).invariantSeparatorsPath
}

/** Un fichier Kotlin de l'app native. [path] est relatif au dépôt. */
class Source(val decl: KoFileDeclaration) {
    val file = File(decl.path)
    val path: String = Native.repoPath(file)
    val module: String = file.relativeTo(Native.root).invariantSeparatorsPath.substringBefore('/')
    val sourceSet: String = decl.sourceSetName
    val isTest: Boolean = sourceSet.endsWith("Test") || sourceSet == "test"
    val pkg: String = decl.packagee?.name ?: ""
    val imports: List<String> = decl.imports.map { it.name }
    val text: String = decl.text

    /** Code sans commentaires ni littéraux de chaîne (les numéros de ligne sont conservés). */
    val code: String by lazy { stripKotlinCommentsAndStrings(text) }

    /** Paquet + nom de fichier : clé des rapports Kover et Pitest. */
    override fun toString() = path
}

object Sources {
    val all: List<Source> by lazy {
        Konsist.scopeFromProject().files
            .map(::Source)
            .filter { it.module in MODULES }
            .sortedBy { it.path }
    }
    val main: List<Source> get() = all.filter { !it.isTest }
    val tests: List<Source> get() = all.filter { it.isTest }

    /** Modules applicatifs (le module :arch, qui contient ces gardes, n'est pas analysé). */
    val MODULES = setOf("core", "player", "ui", "androidApp", "desktopApp")
}

/**
 * Retire commentaires (y compris imbriqués) et contenu des chaînes ("…", """…""", '…') d'un source Kotlin, en gardant
 * les retours à la ligne : les règles par motif ne voient que le code.
 */
fun stripKotlinCommentsAndStrings(src: String): String {
    val out = StringBuilder(src.length)
    var i = 0
    val n = src.length
    fun keepNewlines(from: Int, to: Int) {
        for (k in from until minOf(to, n)) if (src[k] == '\n') out.append('\n')
    }
    while (i < n) {
        val c = src[i]
        val next = if (i + 1 < n) src[i + 1] else '\u0000'
        when {
            c == '/' && next == '/' -> {
                while (i < n && src[i] != '\n') i++
            }
            c == '/' && next == '*' -> {
                var depth = 1
                val start = i
                i += 2
                while (i < n && depth > 0) {
                    if (src.startsWith("/*", i)) { depth++; i += 2 } else if (src.startsWith("*/", i)) { depth--; i += 2 } else i++
                }
                keepNewlines(start, i)
            }
            src.startsWith("\"\"\"", i) -> {
                val end = src.indexOf("\"\"\"", i + 3).let { if (it < 0) n else it + 3 }
                out.append("\"\"")
                keepNewlines(i, end)
                i = end
            }
            c == '"' || c == '\'' -> {
                var j = i + 1
                while (j < n && src[j] != c && src[j] != '\n') j += if (src[j] == '\\') 2 else 1
                out.append(c).append(c)
                i = minOf(j + 1, n)
            }
            else -> { out.append(c); i++ }
        }
    }
    return out.toString()
}

/** Composantes fortement connexes de plus d'un nœud (Tarjan), triées : les cycles du graphe. */
fun findCycles(graph: Map<String, Set<String>>): List<List<String>> {
    var index = 0
    val idx = HashMap<String, Int>()
    val low = HashMap<String, Int>()
    val stack = ArrayDeque<String>()
    val onStack = HashSet<String>()
    val out = mutableListOf<List<String>>()
    fun visit(v: String) {
        idx[v] = index; low[v] = index; index++
        stack.addLast(v); onStack += v
        for (w in graph[v].orEmpty()) {
            if (w !in idx) { visit(w); low[v] = minOf(low.getValue(v), low.getValue(w)) } else if (w in onStack) low[v] = minOf(low.getValue(v), idx.getValue(w))
        }
        if (low[v] == idx[v]) {
            val scc = mutableListOf<String>()
            do { val w = stack.removeLast(); onStack -= w; scc += w } while (w != v)
            if (scc.size > 1) out += scc.sorted()
        }
    }
    for (v in graph.keys.sorted()) if (v !in idx) visit(v)
    return out.sortedBy { it.first() }
}

/** Lignes (1-based) où le motif apparaît dans le code. */
fun Regex.lines(code: String): List<Int> = findAll(code).map { m -> code.substring(0, m.range.first).count { it == '\n' } + 1 }.toList()

object Baselines {
    const val FILE = "apps/native/config/baselines.json"
    private val file = File(Native.repoRoot, FILE)
    private val update = System.getenv("ARCH_UPDATE_BASELINES") == "1"

    fun load(): JsonObject = Json.parseToJsonElement(file.readText()).jsonObject

    private fun write(key: String, value: JsonElement) {
        val all = load().toMutableMap()
        all[key] = value
        file.writeText(toJson(JsonObject(all.toSortedMap())) + "\n")
    }

    /** Liste d'exceptions : l'état réel doit être EXACTEMENT la liste gelée. */
    fun list(key: String, label: String, actual: Collection<String>) {
        val sorted = actual.toSortedSet().toList()
        if (update) return write(key, JsonArray(sorted.map(::JsonPrimitive)))
        val baseline = (load()[key] as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty().toSet()
        val added = sorted.filter { it !in baseline }
        val gone = baseline.filter { it !in sorted }.sorted()
        val problems = added.map { "+ $it (nouvelle exception : corriger le code)" } +
            gone.map { "- $it (dette remboursée : retirer l'entrée de $FILE, ou ARCH_UPDATE_BASELINES=1)" }
        if (problems.isNotEmpty()) fail("$label :\n${problems.joinToString("\n")}")
    }

    /**
     * Plafonds par entrée : une valeur > [max] doit avoir un plafond gelé, qui ne peut pas monter. Avec [tighten], une
     * valeur passée sous son plafond oblige à l'abaisser (le cliquet se resserre à chaque remboursement).
     */
    fun ceilings(key: String, label: String, actual: Map<String, Int>, max: Int = 0, hint: String = "", tighten: Boolean = true) {
        val over = actual.filterValues { it > max }.toSortedMap()
        if (update) return write(key, JsonObject(over.mapValues { JsonPrimitive(it.value) }))
        val ceilings = (load()[key] as? JsonObject)?.mapValues { it.value.jsonPrimitive.double.toInt() }.orEmpty()
        val problems = mutableListOf<String>()
        for ((item, value) in over) {
            val ceiling = ceilings[item]
            if (ceiling == null) problems += "+ $item : $value (max $max)${if (hint.isEmpty()) "" else " — $hint"}"
            else if (value > ceiling) problems += "+ $item : $value, plafond $ceiling — ne doit plus augmenter"
        }
        for (item in ceilings.keys.sorted()) {
            if (item !in over) problems += "- $item : revenu à ${actual[item] ?: 0} (≤ $max), retirer l'entrée de $FILE"
            else if (tighten && over.getValue(item) < ceilings.getValue(item)) problems += "- $item : ${over[item]} < plafond ${ceilings[item]}, abaisser le plafond (ARCH_UPDATE_BASELINES=1)"
        }
        if (problems.isNotEmpty()) fail("$label :\n${problems.joinToString("\n")}")
    }

    /** Plancher global (clé `floors`) : ne peut pas baisser ; monte avec ARCH_UPDATE_BASELINES=1. */
    fun floor(name: String, actual: Int, label: String) {
        val floors = (load()["floors"] as? JsonObject).orEmpty()
        val floor = floors[name]?.jsonPrimitive?.double?.toInt() ?: 0
        if (update) return write("floors", JsonObject((floors + (name to JsonPrimitive(maxOf(actual, floor)))).toSortedMap()))
        assertTrue(actual >= floor, "$label : $actual < plancher $floor (on ne retire pas de tests)")
    }

    /** Sérialisation identique à `JSON.stringify(v, null, 2)` (fichier partagé avec les scripts Node). */
    fun toJson(e: JsonElement, indent: String = ""): String {
        val inner = "$indent  "
        return when (e) {
            is JsonObject -> if (e.isEmpty()) "{}" else e.entries.joinToString(",\n", "{\n", "\n$indent}") { (k, v) -> "$inner${JsonPrimitive(k)}: ${toJson(v, inner)}" }
            is JsonArray -> if (e.isEmpty()) "[]" else e.joinToString(",\n", "[\n", "\n$indent]") { "$inner${toJson(it, inner)}" }
            else -> e.toString()
        }
    }
}
