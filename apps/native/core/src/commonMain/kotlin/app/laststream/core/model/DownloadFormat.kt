package app.laststream.core.model

import kotlin.math.roundToLong

/** Jauge d'espace : pourcentage et niveau (`Warn` à 90 %, `Full` à 100 %). */
enum class SpaceLevel { Ok, Warn, Full }

/**
 * Présentation des téléchargements (apps/web/src/downloads/viewModel.ts, speed.ts) : tailles, avancement, sous-titres,
 * débit et temps restant. Fonctions pures, sans URL.
 */
object DownloadFormat {
    private val UNITS_FR = listOf("o", "Ko", "Mo", "Go", "To")
    private val UNITS_EN = listOf("B", "KB", "MB", "GB", "TB")

    /** Taille lisible, base 1024 : « 1,4 Go », « 820 Mo » (anglais : « 1.4 GB »). */
    fun bytes(n: Long, french: Boolean = true): String {
        val units = if (french) UNITS_FR else UNITS_EN
        if (n <= 0) return "0 ${units[0]}"
        var value = n.toDouble()
        var unit = 0
        while (value >= 1024 && unit < units.lastIndex) {
            value /= 1024
            unit++
        }
        if (unit == 0) return "${value.roundToLong()} ${units[0]}"
        // Un arrondi qui atteindrait 1024 passe à l'unité suivante (« 1 Go », pas « 1024 Mo »).
        if (value >= 1023.5 && unit < units.lastIndex) {
            value /= 1024
            unit++
        }
        val text = if (value >= 100) value.roundToLong().toString() else oneDecimal(value, french)
        return "$text ${units[unit]}"
    }

    private fun oneDecimal(v: Double, french: Boolean): String {
        val tenths = (v * 10).roundToLong()
        val s = if (tenths % 10 == 0L) (tenths / 10).toString() else "${tenths / 10}.${tenths % 10}"
        return if (french) s.replace('.', ',') else s
    }

    /** Avancement 0..100, null si la taille est inconnue ; un téléchargement terminé vaut 100. */
    fun percent(item: DownloadItem): Int? {
        if (item.state == DownloadState.Done) return 100
        val total = item.bytesTotal?.takeIf { it > 0 } ?: return null
        return (item.bytesDone * 100 / total).toInt().coerceIn(0, 100)
    }

    /** « S1 É3 · 1,2 Go sur 2,4 Go », « 820 Mo », ou « environ 2 Go » avant le premier octet. */
    fun subtitle(item: DownloadItem, french: Boolean = true): String {
        val ep = if (item.season != null && item.episode != null) (if (french) "S${item.season} É${item.episode}" else "S${item.season} E${item.episode}") else ""
        val total = item.bytesTotal
        val size = when {
            total != null && total > 0 -> bytes(item.bytesDone, french) + (if (french) " sur " else " of ") + bytes(total, french)
            item.bytesDone > 0 -> bytes(item.bytesDone, french)
            item.estimatedSize != null -> (if (french) "environ " else "about ") + bytes(item.estimatedSize, french)
            else -> ""
        }
        return listOf(ep, size).filter { it.isNotEmpty() }.joinToString(" · ")
    }

    /** Jauge : pourcentage de la limite (0 sans limite) et niveau. */
    fun gauge(space: StorageSpace): Pair<Int, SpaceLevel> {
        val limit = space.limit?.takeIf { it > 0 } ?: space.available?.let { it + space.used }?.takeIf { it > 0 } ?: return 0 to SpaceLevel.Ok
        val ratio = space.used.toDouble() / limit
        val level = when {
            ratio >= 1.0 -> SpaceLevel.Full
            ratio >= 0.9 -> SpaceLevel.Warn
            else -> SpaceLevel.Ok
        }
        return (ratio * 100).roundToLong().toInt().coerceIn(0, 100) to level
    }

    /** Débit (octets/s) mesuré entre deux relevés ; 0 si l'intervalle est nul. */
    fun speed(bytesBefore: Long, bytesAfter: Long, millis: Long): Long =
        if (millis <= 0) 0 else ((bytesAfter - bytesBefore).coerceAtLeast(0) * 1000 / millis)

    /** Temps restant (s) au débit donné, null si inconnu. */
    fun etaSeconds(item: DownloadItem, bytesPerSec: Long): Long? {
        val total = item.bytesTotal ?: return null
        if (bytesPerSec <= 0) return null
        return ((total - item.bytesDone).coerceAtLeast(0) + bytesPerSec - 1) / bytesPerSec
    }

    /** « 1 h 05 », « 12 min », « 40 s ». */
    fun duration(seconds: Long): String = when {
        seconds >= 3600 -> "${seconds / 3600} h ${(seconds % 3600 / 60).toString().padStart(2, '0')}"
        seconds >= 60 -> "${seconds / 60} min"
        else -> "${seconds.coerceAtLeast(0)} s"
    }
}
