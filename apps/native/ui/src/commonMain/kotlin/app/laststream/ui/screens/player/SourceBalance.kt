package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource

/**
 * Source « Recommandée » équilibrée (retour de gregoire, 16/12) : par défaut, une 4K légère (WEB-DL, encodage HEVC de
 * quelques Go) plutôt que le REMUX de 70 Go que le score du serveur met en tête. Les REMUX, images disque (ISO, BDMV,
 * BD50…) et les sources dont le débit estimé dépasse le plafond passent après les autres : elles restent dans la liste,
 * pour un choix explicite. Fonctions pures, testées par propriétés.
 */
object SourceBalance {
    /** Plafond de débit par défaut (kb/s) : 25 Mb/s, soit ~22 Go pour un film de 2 h. Un REMUX 4K dépasse 50 Mb/s. */
    const val DEFAULT_MAX_KBPS = 25_000

    /** Part du débit de la connexion qu'une source peut occuper (BANDWIDTH_HEADROOM du web). */
    const val HEADROOM = 0.8

    /** Durée supposée quand elle est inconnue : 2 h pour un film, 45 min pour un épisode. */
    const val MOVIE_MINUTES = 120
    const val EPISODE_MINUTES = 45

    private val DISC = Regex("""(?i)(\bremux\b|\biso\b|\.iso$|\bbdmv\b|\bbd ?(25|50|66|100)\b|complete[ ._-]?(uhd[ ._-]?)?blu-?ray|\bdisc\b|\bm2ts\b)""")

    /** REMUX ou image disque (ISO, BDMV, BD50…) : très lourd, jamais choisi d'office. */
    fun isDisc(s: StreamSource): Boolean = listOfNotNull(s.label, s.filename, s.quality, s.sourceType).any { DISC.containsMatchIn(it) }

    /** Débit en kb/s : celui annoncé par le serveur, sinon estimé (taille ÷ durée) ; null si la taille est inconnue. */
    fun estKbps(s: StreamSource, minutes: Int): Long? {
        s.bitrateKbps?.takeIf { it > 0 }?.let { return it }
        val bytes = s.sizeBytes?.takeIf { it > 0 } ?: return null
        val sec = minutes.coerceAtLeast(1) * 60L
        return bytes * 8 / 1000 / sec
    }

    /**
     * Plafond de débit effectif (kb/s) : le plus bas entre le plafond équilibré et 80 % du débit de la connexion réglé
     * ([bandwidthMbps], 0 = automatique ou inconnu).
     */
    fun maxKbps(bandwidthMbps: Int, balanced: Int = DEFAULT_MAX_KBPS): Int {
        val link = if (bandwidthMbps > 0) (bandwidthMbps * 1000 * HEADROOM).toInt() else Int.MAX_VALUE
        return minOf(balanced, link)
    }

    /** Source équilibrée : ni REMUX ni image disque, et débit estimé sous le plafond (taille inconnue : acceptée). */
    fun isBalanced(s: StreamSource, minutes: Int, maxKbps: Int): Boolean {
        if (isDisc(s)) return false
        val kbps = estKbps(s, minutes) ?: return true
        return maxKbps <= 0 || kbps <= maxKbps
    }

    /**
     * Hauteur maximale du réglage « Résolution maximale » (`auto`, `720p`…`2160p`) ; `auto` : celle de l'appareil
     * ([deviceMax], 0 = inconnue). Un réglage explicite ne dépasse jamais ce que l'appareil sait décoder.
     */
    fun capHeight(setting: String, deviceMax: Int): Int {
        val explicit = setting.removeSuffix("p").toIntOrNull()?.takeIf { it > 0 } ?: return deviceMax
        return if (deviceMax > 0) minOf(explicit, deviceMax) else explicit
    }

    /** Débit de connexion réglé en Mb/s (`auto` : 0). */
    fun bandwidthMbps(setting: String): Int = setting.toIntOrNull()?.coerceAtLeast(0) ?: 0
}

/** Contraintes du choix automatique : plafond de résolution (0 = aucun), de débit (0 = aucun), durée du titre. */
data class SourceBudget(val maxHeight: Int = 0, val maxKbps: Int = SourceBalance.DEFAULT_MAX_KBPS, val minutes: Int = SourceBalance.MOVIE_MINUTES)
