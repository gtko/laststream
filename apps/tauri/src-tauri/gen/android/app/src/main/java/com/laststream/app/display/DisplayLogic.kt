package com.laststream.app.display

/** Logique pure de la détection de l'écran : choix de la sortie la plus fine annoncée, testée sans appareil. */
object DisplayLogic {
    /** Une sortie vidéo en pixels physiques. */
    data class Output(val width: Int, val height: Int) {
        val valid: Boolean get() = width > 0 && height > 0
        val shortSide: Int get() = minOf(width, height)
    }

    /**
     * Sortie à retenir parmi celles que le système annonce (mode d'affichage courant d'abord, taille réelle de l'écran ensuite) :
     * la plus fine valable. Une box Android TV peut dessiner l'interface en 1080p tout en sortant en 4K : la WebView n'en voit
     * que le 1080p, le mode d'affichage dit la vérité.
     */
    fun best(vararg candidates: Output?): Output? = candidates.filterNotNull().filter { it.valid }.maxByOrNull { it.shortSide }

    /** Mémoire sous laquelle une box ne tient pas une source 4K (HEVC 10 bits recopié image par image) : 3 Go. */
    const val LOW_MEMORY_BYTES = 3L * 1024 * 1024 * 1024

    /** Plafond 1080p d'une box à petite mémoire (Chromecast Google TV 4K : 2 Go, la lecture 4K la faisait tuer). */
    val FULL_HD = Output(1920, 1080)

    /** Sortie retenue pour le plafond de résolution : jamais au-delà du 1080p sur un appareil de moins de 3 Go. */
    fun forMemory(best: Output?, totalMemBytes: Long): Output? =
        if (best != null && totalMemBytes in 1 until LOW_MEMORY_BYTES && best.shortSide > FULL_HD.shortSide) FULL_HD else best
}
