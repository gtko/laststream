package app.laststream.arch

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Concept 5 — Cœur pur : dans les zones de [PureCore.ZONES], aucun effet de bord : pas d'I/O (fichiers, réseau,
 * console), pas d'horloge, pas d'aléatoire, pas de minuterie ni de `GlobalScope` / `Dispatchers`, pas de lecture de
 * l'environnement. L'heure, le hasard et l'environnement se passent en paramètre.
 */
class Concept5CoeurPurTest {
    private val effects = listOf(
        "I/O" to Regex("""\b(File|FileInputStream|FileOutputStream|Socket|URL|HttpClient)\s*\(|\bprintln\s*\(|\bprint\s*\(|System\.(out|err|`in`)\b|\breadText\s*\(|\bwriteText\s*\("""),
        "horloge" to Regex("""System\.(currentTimeMillis|nanoTime)|Clock\.System|\bInstant\.now|\bLocalDate(Time)?\.now|\bTimeSource\b"""),
        "aléatoire" to Regex("""\bRandom\b|randomUUID|\.shuffled\(\s*\)|\.random\(\s*\)"""),
        "concurrence" to Regex("""\bGlobalScope\b|\bDispatchers\.|\bThread\b|\brunBlocking\b|\bdelay\s*\(|\bCoroutineScope\s*\("""),
        "environnement" to Regex("""System\.(getenv|getProperty|setProperty)|Locale\.getDefault|Runtime\.getRuntime"""),
    )
    private val forbiddenImports = listOf(
        "java.io", "java.nio", "java.net", "java.time", "kotlin.random", "kotlin.time.Clock", "kotlinx.datetime.Clock",
        "io.ktor", "okhttp3", "android.", "com.sun.jna", "kotlinx.coroutines.GlobalScope", "kotlinx.coroutines.Dispatchers",
    )

    @Test
    fun `concept 5 (cœur pur) - les zones déclarées existent`() {
        val missing = PureCore.ZONES.filter { z -> Sources.main.none { it.path == z || (z.endsWith("/") && it.path.startsWith(z)) } }
        assertEquals(emptyList(), missing, "Zones du cœur pur introuvables (fichier déplacé ? mettre à jour PureCore.ZONES)")
    }

    @Test
    fun `concept 5 (cœur pur) - aucun effet de bord dans le cœur`() {
        val found = PureCore.files.flatMap { src ->
            val byCode = effects.flatMap { (kind, re) -> re.lines(src.code).map { "${src.path} :: $kind (ligne $it)" } }
            val byImport = src.imports.filter { imp -> forbiddenImports.any { imp.startsWith(it) } }.map { "${src.path} :: import $it" }
            byCode + byImport
        }.map { it.replace(Regex(""" \(ligne \d+\)"""), "") }
        // Une entrée par fichier et par nature d'effet : déplacer une ligne ne change pas la liste.
        Baselines.list("native-pure-core-effects", "Effets de bord dans le cœur pur (les passer en paramètre)", found.toSet())
    }
}
