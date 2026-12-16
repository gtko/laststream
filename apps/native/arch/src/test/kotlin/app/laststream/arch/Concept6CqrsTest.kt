package app.laststream.arch

import com.lemonappdev.konsist.api.declaration.KoFunctionDeclaration
import kotlin.test.Test

/**
 * Concept 6 — CQRS : dans les interfaces des dépôts (core.repo) et du lecteur (`PlayerEngine`), une méthode est soit
 * une requête (renvoie une valeur, nom de lecture), soit une commande (renvoie `Unit` ou `Result<…>`, nom d'action) :
 * - une requête ne porte pas un nom de commande (set…, save…, remove…) ;
 * - une méthode nommée comme une lecture (get…, list…, find…, is…, has…, count…, search…) ne renvoie ni Unit ni Result ;
 * - dans les implémentations, une requête n'écrit pas côté serveur (POST/PUT/PATCH/DELETE) ni dans les réglages.
 */
class Concept6CqrsTest {
    private val commandVerbs = listOf(
        "set", "save", "add", "remove", "delete", "update", "create", "sign", "select", "start", "stop", "cancel", "open",
        "leave", "refresh", "restore", "release", "mark", "record", "toggle", "seek", "play", "pause", "load", "clear", "put", "post",
    )
    private val queryVerbs = listOf("get", "list", "find", "count", "has", "is", "search", "read")
    private val writes = Regex("""HttpMethod\.(Post|Put|Patch|Delete)|\bsettings\.set\s*\(|\.userUnit\s*\(""")

    private fun startsWithVerb(name: String, verbs: List<String>) =
        verbs.any { name == it || (name.startsWith(it) && name.getOrNull(it.length)?.isUpperCase() == true) }

    private fun isCommandReturn(f: KoFunctionDeclaration): Boolean {
        val t = f.returnType?.text?.trim() ?: return true
        return t == "Unit" || t.startsWith("Result<")
    }

    private val ports: List<Pair<Source, com.lemonappdev.konsist.api.declaration.KoInterfaceDeclaration>> by lazy {
        Sources.main
            .filter { it.pkg == "app.laststream.core.repo" || it.path.endsWith("/player/PlayerEngine.kt") }
            .flatMap { src -> src.decl.interfaces().map { src to it } }
    }

    @Test
    fun `concept 6 (CQRS) - requêtes et commandes séparées dans les interfaces`() {
        val violations = ports.flatMap { (src, itf) ->
            itf.functions().mapNotNull { f ->
                val command = isCommandReturn(f)
                when {
                    !command && startsWithVerb(f.name, commandVerbs) -> "${src.path} :: ${itf.name}.${f.name} (requête au nom de commande)"
                    command && startsWithVerb(f.name, queryVerbs) -> "${src.path} :: ${itf.name}.${f.name} (lecture qui renvoie Unit/Result)"
                    else -> null
                }
            }
        }
        Baselines.list("native-cqrs-port-violations", "Méthodes de dépôt ni requête ni commande", violations)
    }

    @Test
    fun `concept 6 (CQRS) - une requête n'écrit jamais`() {
        val queries = ports.flatMap { (_, itf) -> itf.functions().filter { !isCommandReturn(it) }.map { it.name } }.toSet()
        val violations = Sources.main.filter { it.module == "core" }.flatMap { src ->
            src.decl.classes(includeNested = true, includeLocal = true).flatMap { c ->
                c.functions().filter { it.hasOverrideModifier && it.name in queries && writes.containsMatchIn(stripKotlinCommentsAndStrings(it.text)) }
                    .map { "${src.path} :: ${c.name}.${it.name}" }
            }
        }
        Baselines.list("native-cqrs-queries-that-write", "Requêtes qui écrivent (renommer en commande)", violations)
    }
}
