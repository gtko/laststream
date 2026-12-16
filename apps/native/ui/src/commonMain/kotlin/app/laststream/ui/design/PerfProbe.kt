package app.laststream.ui.design

import androidx.compose.runtime.Composable
import androidx.compose.runtime.NonRestartableComposable
import androidx.compose.runtime.SideEffect

/**
 * Sondes de performance de l'interface (voir apps/native/docs/performance.md) :
 *  - compteurs de recomposition par zone (cartes, rangées, accueil, coque), lus par le test de fluidité
 *    (`ui/src/desktopTest/.../perf/UiFluidityTest`) pour détecter une recomposition globale à chaque pas de focus ;
 *  - repères de temps ([mark]) émis par les écrans (accueil prêt…), relayés par l'app de bureau en mode mesure.
 *
 * Inactives par défaut : une sonde coûte alors la lecture d'un booléen par composition.
 */
object PerfProbe {
    /** Active le comptage (tests de performance uniquement). */
    var enabled: Boolean = false

    /** Reçoit les repères de temps (`home` : première image de l'accueil avec ses rangées) ; null : ignorés. */
    var onMark: ((String) -> Unit)? = null

    private val counts = HashMap<String, Int>()

    /** Compositions comptées par zone depuis le dernier [reset]. Lue sur le fil de l'interface ou après `waitForIdle`. */
    fun counts(): Map<String, Int> = HashMap(counts)

    fun reset() = counts.clear()

    internal fun count(zone: String) {
        counts[zone] = (counts[zone] ?: 0) + 1
    }

    fun mark(name: String) {
        onMark?.invoke(name)
    }
}

/**
 * Compte une composition de la fonction appelante dans la zone [zone]. Non redémarrable : elle s'exécute exactement quand
 * la portée de l'appelant est (re)composée, et jamais quand elle est sautée.
 */
@Composable
@NonRestartableComposable
fun RecompositionProbe(zone: String) {
    if (PerfProbe.enabled) SideEffect { PerfProbe.count(zone) }
}

/** Zones comptées (constantes partagées par les écrans et le test). */
object PerfZones {
    const val CARD = "card"
    const val ROW = "row"
    const val ROW_ITEM = "rowItem"
    const val HOME = "home"
    const val SHELL = "shell"
}
