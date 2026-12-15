package app.laststream.arch

import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Concept 8 — Pyramide de tests : beaucoup d'unitaires, des tests d'intégration, quelques parcours de bout en bout.
 * - e2e : fichiers de test qui composent l'app entière (`App(`) et la pilotent au clavier / à la télécommande
 *   (`performKeyInput`), comme ui/src/desktopTest/…/NavigationTest ; on compte leurs étapes vérifiées
 *   (`assertFocus`, `waitText`, `moveUntil`, `assert…` en début de ligne) ;
 * - intégration : tests qui rendent de l'interface Compose (runComposeUiTest, ImageComposeScene…) ou une vraie
 *   fenêtre (fumée mpv) ; on compte leurs `@Test` ;
 * - unitaires : tous les autres `@Test`.
 * Forme exigée : unitaires > intégration > étapes e2e ; planchers (« floors ») : aucun étage ne perd de tests.
 */
class Concept8PyramideTest {
    private val test = Regex("""@Test\b""")
    private val renders = Regex("""\b(runComposeUiTest|runDesktopComposeUiTest|ImageComposeScene|renderComposeScene|setContent|singleWindowApplication|Window)\s*[({]""")
    private val e2eStep = Regex("""(?m)^\s*(assertFocus|waitText|moveUntil|assert\w*)\s*\(""")

    data class Pyramid(val unit: Int, val integration: Int, val e2e: Int)

    private fun isE2e(src: Source) = src.module == "ui" && Regex("""\bApp\s*\(""").containsMatchIn(src.code) && src.code.contains("performKeyInput")

    private fun pyramid(): Pyramid {
        var unit = 0
        var integration = 0
        var e2e = 0
        for (src in Sources.tests) {
            val n = test.findAll(src.code).count()
            when {
                isE2e(src) -> e2e += e2eStep.findAll(src.code).count()
                renders.containsMatchIn(src.code) -> integration += n
                else -> unit += n
            }
        }
        return Pyramid(unit, integration, e2e)
    }

    @Test
    fun `concept 8 (pyramide) - unitaires plus nombreux que l'intégration, elle-même plus nombreuse que les étapes e2e`() {
        val p = pyramid()
        assertTrue(p.e2e > 0 && p.integration > p.e2e && p.unit > p.integration, "pyramide inversée : $p")
        Baselines.floor("native-unit-tests", p.unit, "Tests unitaires natifs")
        Baselines.floor("native-integration-tests", p.integration, "Tests d'intégration natifs (interface rendue)")
        Baselines.floor("native-e2e-steps", p.e2e, "Étapes des parcours e2e natifs")
    }
}
