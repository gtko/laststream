package app.laststream.core.model

/** Éléments sociaux que le mode cinéma peut masquer (socialStore.ts du web, `CINEMA_ELEMENTS`), dans l'ordre du menu. */
enum class CinemaElement { Bubbles, Notes, Markers, FriendsPresence, MyPresence, PartyRequests }

/** Durée choisie dans le menu du mode cinéma : fin du film, une heure, toujours. */
enum class CinemaDuration { Film, Hour, Always }

/**
 * État du mode cinéma (playbackSocial.ts du web) : actif ou non, échéance ([untilMs] pour « 1 heure », sinon la durée seule),
 * éléments masqués. Pur, sans horloge : `now` est passé par l'appelant.
 */
data class CinemaState(
    val active: Boolean = false,
    val duration: CinemaDuration = CinemaDuration.Film,
    val untilMs: Long? = null,
    val sinceMs: Long? = null,
    val hidden: Set<CinemaElement> = CinemaRules.MENU_DEFAULT,
)

/** Règles pures du mode cinéma et de la carte de chaleur des réactions (playbackSocial.ts du web). */
object CinemaRules {
    const val HOUR_MS = 3_600_000L

    /** Cases cochées d'office : bulles, notes, marqueurs et « un ami regarde aussi » (`CINEMA_MENU_DEFAULT`). */
    val MENU_DEFAULT: Set<CinemaElement> = setOf(CinemaElement.Bubbles, CinemaElement.Notes, CinemaElement.Markers, CinemaElement.FriendsPresence)

    /** Démarre le mode avec la durée et les cases du brouillon ; « 1 heure » fixe l'échéance. */
    fun start(draft: CinemaState, now: Long): CinemaState =
        draft.copy(active = true, sinceMs = now, untilMs = if (draft.duration == CinemaDuration.Hour) now + HOUR_MS else null)

    fun stop(c: CinemaState): CinemaState = c.copy(active = false, untilMs = null, sinceMs = null)

    /** Actif à cet instant : l'échéance d'une heure passée le coupe (`cinemaOn`). */
    fun on(c: CinemaState, now: Long): Boolean = c.active && (c.untilMs == null || now < c.untilMs)

    /** Éléments masqués maintenant : ceux du mode actif, plus ceux du réglage « messages seulement » ([quiet]). */
    fun hidden(c: CinemaState, now: Long, quiet: Set<CinemaElement> = emptySet()): Set<CinemaElement> =
        if (on(c, now)) quiet + c.hidden else quiet

    /** La durée ne change pas pendant le mode (« désactive puis réactive ») ; les cases, si. */
    fun withDuration(c: CinemaState, d: CinemaDuration): CinemaState = if (c.active) c else c.copy(duration = d)

    fun toggle(c: CinemaState, e: CinemaElement): CinemaState = c.copy(hidden = if (e in c.hidden) c.hidden - e else c.hidden + e)

    /** « Jusqu'à la fin de ce film » : levé à la fin de la lecture ou à moins d'une seconde de la fin (`filmEnded`). */
    fun filmEnded(c: CinemaState, timeSec: Double, durationSec: Double, ended: Boolean = false): Boolean {
        if (!c.active || c.duration != CinemaDuration.Film) return false
        return ended || (durationSec.isFinite() && durationSec > 30 && timeSec >= durationSec - 1)
    }

    /** Heures et minutes restantes pour « 1 h 33 restantes » / « 12 min restantes » ; null sans durée. */
    fun remaining(seconds: Double): Pair<Int, Int>? {
        if (!seconds.isFinite() || seconds <= 0) return null
        val m = kotlin.math.round(seconds / 60).toInt()
        return (m / 60) to (if (m / 60 > 0) m % 60 else maxOf(1, m))
    }
}

/** Barre de la carte de chaleur : hauteur 0..1 et teinte 0..3 selon la part du maximum (`heatBars`). */
data class HeatBar(val h: Float, val level: Int)

object HeatRules {
    const val BUCKETS = 60

    /** Barres de la carte ; rien si toutes les tranches sont nulles. */
    fun bars(buckets: List<Int>): List<HeatBar> {
        val clean = buckets.map { if (it > 0) it else 0 }
        val max = clean.maxOrNull() ?: 0
        if (max <= 0) return emptyList()
        return clean.map { v ->
            val r = v.toFloat() / max
            HeatBar(r, if (r >= 0.8f) 3 else if (r >= 0.5f) 2 else if (r >= 0.25f) 1 else 0)
        }
    }

    /** Index de la tranche de la position courante, −1 sans durée (`bucketAt`). */
    fun bucketAt(timeSec: Double, durationSec: Double, n: Int): Int {
        if (!(durationSec > 0) || n <= 0 || !timeSec.isFinite()) return -1
        return kotlin.math.floor(timeSec / durationSec * n).toInt().coerceIn(0, n - 1)
    }

    /** Tranches d'une liste de positions (services/core `heatmapBuckets`) : sert à la démo et au repli. */
    fun buckets(positions: List<Double>, durationSec: Double, n: Int = BUCKETS): List<Int> {
        val out = IntArray(n)
        if (durationSec > 0 && n > 0) positions.forEach { p -> if (p.isFinite() && p >= 0) out[bucketAt(p, durationSec, n)]++ }
        return out.toList()
    }
}
