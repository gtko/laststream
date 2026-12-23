package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource

/**
 * Bascule automatique de source, comme le web (`failover.ts`) : une erreur de lecture, ou un démarrage sans première image
 * au bout de [STARTUP_TIMEOUT_MS], fait essayer la source suivante du classement, au plus [MAX_SWITCHES] fois. Un blocage
 * après un démarrage réussi (coupure réseau ponctuelle) n'est jamais une raison de changer de source. Logique pure.
 */
object SourceFailover {
    const val MAX_SWITCHES = 3

    /** Délai avant la première image (le débridage et le transcodage à la demande démarrent lentement). */
    const val STARTUP_TIMEOUT_MS = 45_000L

    /**
     * Source à essayer après un échec : la première du classement non encore essayée, en gardant la langue française de la
     * source en échec quand une autre existe. Null au-delà du plafond de [switches] ou sans source restante.
     */
    fun next(ranked: List<StreamSource>, current: StreamSource?, tried: Set<String>, switches: Int): StreamSource? {
        if (switches >= MAX_SWITCHES) return null
        val open = ranked.filter { it.id !in tried && it.id != current?.id }
        val french = current?.let(::isFrench)
        return open.firstOrNull { french == null || isFrench(it) == french } ?: open.firstOrNull()
    }

    /** Le démarrage a-t-il dépassé le délai sans première image ? */
    fun startupTimedOut(started: Boolean, elapsedMs: Long, limitMs: Long = STARTUP_TIMEOUT_MS): Boolean = !started && elapsedMs >= limitMs

    private fun isFrench(s: StreamSource) = SourceChoice.audioLangs(s).let { "FR" in it || "MULTI" in it }
}
