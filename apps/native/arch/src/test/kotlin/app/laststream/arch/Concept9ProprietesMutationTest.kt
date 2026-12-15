package app.laststream.arch

import kotlin.test.Test

/**
 * Concept 9 — Propriétés et mutation :
 * - chaque fichier du cœur pur (concept 5) qui contient de la logique (`fun`) est exercé par un test de propriétés
 *   kotest-property (`checkAll` / `forAll`) qui nomme une de ses déclarations (« native-core-without-property-tests ») ;
 * - le nombre de propriétés ne baisse pas (plancher « native-property-tests ») ;
 * - la mutation (Pitest, tâches `pitest` de core et player) est vérifiée par scripts/arch/native-mutation-pr.mjs avec un
 *   score plancher par fichier (« mutation-score-floors » de config/baselines.json).
 */
class Concept9ProprietesMutationTest {
    private val property = Regex("""\b(checkAll|forAll|checkAllSuspend)\s*[(<{]""")

    private val propertyTests: List<Source> by lazy { Sources.tests.filter { property.containsMatchIn(it.code) } }

    private fun declaredNames(src: Source): Set<String> = buildSet {
        addAll(src.decl.classes().map { it.name })
        addAll(src.decl.objects().map { it.name })
        addAll(src.decl.interfaces().map { it.name })
        addAll(src.decl.functions().map { it.name })
    }

    /** De la logique : une fonction avec un corps, hors interfaces (les méthodes par défaut d'un port ne comptent pas). */
    private fun hasLogic(src: Source) = src.decl.functions(includeNested = true, includeLocal = false).any { f ->
        (f.hasBlockBody || f.hasExpressionBody) && f.containingDeclaration !is com.lemonappdev.konsist.api.declaration.KoInterfaceDeclaration
    }

    @Test
    fun `concept 9 (propriétés) - chaque fichier du cœur a un test de propriétés`() {
        val missing = PureCore.files.filter(::hasLogic).filter { src ->
            val names = declaredNames(src)
            propertyTests.none { t -> names.any { Regex("""\b${Regex.escape(it)}\b""").containsMatchIn(t.code) } }
        }.map { it.path }
        Baselines.list("native-core-without-property-tests", "Fichiers du cœur pur sans test de propriétés (kotest-property)", missing)
    }

    @Test
    fun `concept 9 (propriétés) - le nombre de propriétés ne baisse pas`() {
        Baselines.floor("native-property-tests", propertyTests.sumOf { property.findAll(it.code).count() }, "Propriétés kotest (checkAll / forAll)")
    }
}
