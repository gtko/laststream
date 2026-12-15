package app.laststream.arch

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Concept 2 — SOLID (responsabilité unique) :
 * - detekt (config/detekt.yml : fonction ≤ 60 lignes, complexité cyclomatique et cognitive ≤ 15, imbrication ≤ 4,
 *   paramètres, nombre de fonctions) : nombre de dépassements par fichier et par règle gelé (« detekt-ceilings ») ;
 * - fichier ≤ 400 lignes : plafond par fichier pour les fichiers déjà trop longs (« native-file-size-ceilings »).
 * Le rapport detekt est produit par les tâches `detekt` des modules (dépendances de :arch:test).
 */
class Concept2SolidTest {
    private val maxFileLines = 400

    @Test
    fun `concept 2 (SOLID) - dépassements detekt gelés par fichier et par règle`() {
        val counts = sortedMapOf<String, Int>()
        for (module in Sources.MODULES) {
            val report = File(Native.root, "$module/build/reports/detekt/detekt.xml")
            assertTrue(report.isFile, "rapport detekt absent : $report (lancer ./gradlew detekt)")
            val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(report)
            val files = doc.getElementsByTagName("file")
            for (i in 0 until files.length) {
                val file = files.item(i) as org.w3c.dom.Element
                val name = Native.PREFIX + file.getAttribute("name").replace('\\', '/')
                val errors = file.getElementsByTagName("error")
                for (j in 0 until errors.length) {
                    val rule = (errors.item(j) as org.w3c.dom.Element).getAttribute("source").removePrefix("detekt.")
                    counts.merge("$name :: $rule", 1, Int::plus)
                }
            }
        }
        Baselines.ceilings("detekt-ceilings", "Dépassements detekt (taille, complexité)", counts, hint = "découper la fonction ou la classe")
    }

    @Test
    fun `concept 2 (SOLID) - taille des fichiers`() {
        val sizes = Sources.main.associate { it.path to it.text.lines().size }
        Baselines.ceilings("native-file-size-ceilings", "Fichiers de plus de $maxFileLines lignes", sizes, max = maxFileLines, hint = "découper le fichier", tighten = false)
    }
}
