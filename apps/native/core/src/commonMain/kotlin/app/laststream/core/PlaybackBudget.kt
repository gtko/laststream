package app.laststream.core

/** Limites de travail simultané et de rétention. Aucun format ni aucune commande du lecteur n'est retiré. */
data class PlaybackBudget(val responses: Int, val requests: Int, val decodes: Int, val imagesMiB: Int) {
    fun imageBytes(heap: Long): Long = minOf(heap / 5, imagesMiB * 1048576L)

    companion object {
        fun forDevice(platform: Platform): PlaybackBudget = when (platform) {
            Platform.AndroidTv -> PlaybackBudget(64, 3, 1, 24)
            Platform.AndroidPhone -> PlaybackBudget(128, 4, 2, 48)
            Platform.Desktop -> PlaybackBudget(256, 6, 3, 96)
        }

        /** Zéro indique une limite inconnue. La préférence ne peut pas relever la limite du décodeur. */
        fun height(preference: String, hardware: Int): Int {
            val user = preference.removeSuffix("p").toIntOrNull()?.takeIf { it > 0 }
            if (hardware <= 0) return user ?: 0
            return minOf(hardware, user ?: hardware)
        }
    }
}
