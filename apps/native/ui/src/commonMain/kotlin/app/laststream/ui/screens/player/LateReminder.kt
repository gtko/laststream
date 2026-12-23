package app.laststream.ui.screens.player

import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx

/** Rappel tard le soir, à la place du compte à rebours : l'heure qu'il est, et celle où finirait l'épisode suivant. */
internal data class LateReminder(val kicker: String, val note: String) {
    companion object {
        private const val HOUR_MS = 3_600_000L
        private const val DAY_MS = 24 * HOUR_MS
        private const val FROM_HOUR = 23
        private const val UNTIL_HOUR = 5

        /** Tard : de 23 h à 5 h, et dès 22 h si l'épisode suivant finirait après minuit (`isLate` de data/endTime.ts). */
        fun isLate(now: Long, nextEndsAt: Long, offsetMin: Int): Boolean {
            val intoDay = (now + offsetMin * 60_000L).mod(DAY_MS)
            val hour = (intoDay / HOUR_MS).toInt()
            if (hour >= FROM_HOUR || hour < UNTIL_HOUR) return true
            return hour == FROM_HOUR - 1 && nextEndsAt > now + DAY_MS - intoDay
        }

        /** [leftSec] : fin de l'épisode en cours et durée du suivant. Null tant qu'il n'est pas tard. */
        fun of(now: Long, offsetMin: Int, leftSec: Double, speed: Double): LateReminder? {
            val end = EndTime.endsAt(now, leftSec, speed)
            if (!isLate(now, end, offsetMin)) return null
            val nowText = EndTime.clockAt(now, offsetMin)
            val endText = EndTime.clockAt(end, offsetMin)
            return LateReminder(
                tx("Il est $nowText", "It’s $nowText"),
                tx("L’épisode suivant finirait à $endText. On continue ?", "The next episode would end at $endText. Keep going?"),
            )
        }
    }
}
