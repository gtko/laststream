package app.laststream.core.repo

import app.laststream.core.model.SensitiveCategory

/**
 * Masquage des scènes sensibles (web : sensitive/engine.ts) : l'image affichée est analysée sur l'appareil par un modèle
 * téléchargé une fois. Rien n'est gardé ni envoyé.
 */
interface SensitiveScenes {
    /** L'analyse peut tourner sur cet appareil. Faux : le réglage le dit au lieu de promettre un masquage. */
    val supported: Boolean

    /** Taille du premier téléchargement, en octets. */
    val downloadBytes: Long

    /** Télécharge au besoin puis charge le modèle ; [onProgress] suit les octets reçus sur le total. Lève si impossible. */
    suspend fun prepare(onProgress: (Long, Long) -> Unit = { _, _ -> })

    /** Catégories de [wanted] reconnues sur une image ARVB de 224 × 224. Prépare le modèle au besoin. */
    suspend fun flagged(argb: IntArray, wanted: Set<SensitiveCategory>): Set<SensitiveCategory>

    /** Fin de la lecture : le modèle quitte la mémoire (il reste sur l'appareil). */
    fun close()
}

/** Aucune analyse (défaut de `AppGraph.sensitive`). */
object NoSensitiveScenes : SensitiveScenes {
    override val supported = false
    override val downloadBytes = 0L
    override suspend fun prepare(onProgress: (Long, Long) -> Unit): Unit = throw UnsupportedOperationException("sensitive")
    override suspend fun flagged(argb: IntArray, wanted: Set<SensitiveCategory>): Set<SensitiveCategory> = emptySet()
    override fun close() {}
}
