package app.laststream.arch

import kotlin.test.Test

/**
 * Concept 3 — Contrats (Design by Contract) :
 * - chaque interface de dépôt (core.repo) et `PlayerEngine` a une suite de contrat abstraite (`abstract class
 *   <Interface>Contract`) dans les tests, exécutée sur chaque implémentation (démo, réelle sur faux serveur, fichier…) ;
 * - chaque DTO de l'API (core/api/Dtos.kt) est vérifié par un test de contrat (fichier `*ContractTest.kt`) : aller-retour
 *   JSON et, quand le type existe côté TypeScript, test de dérive contre apps/web/src/data/userApi.ts.
 */
class Concept3ContratsTest {
    private val contractInterfaces: List<Pair<Source, String>> by lazy {
        Sources.main
            .filter { it.pkg == "app.laststream.core.repo" || it.path.endsWith("/player/PlayerEngine.kt") }
            .flatMap { src -> src.decl.interfaces().filter { !it.hasSealedModifier }.map { src to it.name } }
    }

    @Test
    fun `concept 3 (contrats) - chaque interface de dépôt et PlayerEngine a une suite de contrat`() {
        val contracts = Sources.tests.flatMap { t -> t.decl.classes().filter { it.hasAbstractModifier }.map { it.name } }.toSet()
        val missing = contractInterfaces.filter { (_, name) -> "${name}Contract" !in contracts }.map { (src, name) -> "${src.path} :: $name" }
        Baselines.list("native-interfaces-without-contract", "Interfaces sans suite de contrat (abstract class <Nom>Contract)", missing)
    }

    @Test
    fun `concept 3 (contrats) - chaque DTO de l'API a un test de contrat`() {
        val dtoFile = Sources.main.single { it.path.endsWith("/core/api/Dtos.kt") }
        val dtos = dtoFile.decl.classes().filter { c -> c.annotations.any { it.name == "Serializable" } }.map { it.name }
        val contractTests = Sources.tests.filter { it.file.name.endsWith("ContractTest.kt") }.joinToString("\n") { it.code }
        val missing = dtos.filter { !Regex("\\b$it\\b").containsMatchIn(contractTests) }.map { "${dtoFile.path} :: $it" }
        Baselines.list("native-dtos-without-contract-test", "DTO sans test de contrat (*ContractTest.kt)", missing)
    }
}
