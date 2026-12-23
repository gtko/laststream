package app.laststream.arch

import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Télécommande : un élément choisissable que la navigation ne connaît pas (`navLeaf`, design/DpadNav.kt) fait perdre le
 * focus ou le saute. Chaque `clickable`, `focusable` ou champ de saisie de l'interface porte donc `navLeaf()`, ou dit
 * qu'il n'est pas choisissable (`focusProperties { canFocus = false }`). Un bouton passe par `lsClickable` ou
 * `FocusableCard`, qui l'ont déjà.
 */
class TelecommandeTest {
    private val control = Regex("""\.(clickable|focusable|combinedClickable|selectable|toggleable)\(|(?<!fun )\bBasic(Secure)?TextField\(""")
    private val known = Regex("""\bnavLeaf\b|canFocus = false""")

    /** Lignes lues avant l'appel (la chaîne de modificateurs) et après (les arguments d'un champ de saisie). */
    private val before = 12
    private val after = 10

    @Test
    fun `télécommande - tout élément choisissable est connu de la navigation`() {
        val missing = Sources.main.filter { it.module == "ui" }.flatMap { src ->
            val lines = src.code.lines()
            lines.indices.filter { i -> !lines[i].startsWith("import ") && control.containsMatchIn(lines[i]) }
                .filter { i -> lines.subList(maxOf(0, i - before), minOf(lines.size, i + after)).none(known::containsMatchIn) }
                .map { i -> "${src.path}:${i + 1} ${lines[i].trim()}" }
        }
        assertTrue(missing.isEmpty(), "Sans navLeaf(), la télécommande perd le focus ici :\n" + missing.joinToString("\n"))
    }
}
