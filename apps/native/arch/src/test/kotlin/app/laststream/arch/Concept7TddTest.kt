package app.laststream.arch

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Concept 7 — TDD :
 * - aucun test désactivé (`@Ignore`, `@Disabled`) ; les tests qui se signalent « ignorés » à l'exécution (`Assume`)
 *   sont plafonnés par fichier (« native-assumed-tests ») ;
 * - Kover est branché sur core, player et ui (rapport XML lu par scripts/arch/native-diff-coverage.mjs, qui exige 90 %
 *   des lignes modifiées couvertes sur PR).
 */
class Concept7TddTest {
    private val disabled = Regex("""@(kotlin\.test\.|org\.junit\.)?(Ignore|Disabled)\b""")
    private val assumed = Regex("""\bAssume\.assume\w*\s*\(|\bassume(True|False|That)\s*\(|\bassumeNotNull\s*\(""")

    @Test
    fun `concept 7 (TDD) - aucun test désactivé`() {
        val found = Sources.tests.flatMap { src -> disabled.lines(src.code).map { "${src.path} :: ligne $it" } }
        Baselines.list("native-disabled-tests", "Tests désactivés (@Ignore / @Disabled)", found)
    }

    @Test
    fun `concept 7 (TDD) - tests ignorés à l'exécution plafonnés`() {
        val counts = Sources.tests.associate { it.path to assumed.findAll(it.code).count() }
        Baselines.ceilings("native-assumed-tests", "Tests qui peuvent se déclarer ignorés (Assume)", counts, hint = "installer la dépendance en CI plutôt que sauter le test")
    }

    @Test
    fun `concept 7 (TDD) - Kover mesure core, player et ui`() {
        val missing = listOf("core", "player", "ui").filter { !File(Native.root, "$it/build.gradle.kts").readText().contains("libs.plugins.kover") }
        assertEquals(emptyList(), missing, "Modules sans Kover (couverture des lignes modifiées impossible)")
    }
}
