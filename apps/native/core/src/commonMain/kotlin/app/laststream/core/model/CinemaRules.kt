package app.laststream.core.model

import kotlin.math.floor

/** Éléments sociaux du lecteur que le mode cinéma masque (socialStore.ts du web, `CINEMA_ELEMENTS`), dans l'ordre du menu. */
enum class CinemaElement { Notes, Markers, FriendsPresence }

/** Durée choisie dans le menu du mode cinéma : fin du film ou de l'épisode, ou une heure. */
enum class CinemaDuration { Film, Hour }

/** État du mode cinéma (playbackSocial.ts du web) ; [untilMs] : échéance de « 1 heure ». Pur : l'heure vient de l'appelant. */
data class CinemaState(
    val active: Boolean = false,
    val duration: CinemaDuration = CinemaDuration.Film,
    val untilMs: Long? = null,
    val hidden: Set<CinemaElement> = CinemaElement.entries.toSet(),
)

/** Règles pures du mode cinéma. */
object CinemaRules {
    const val HOUR_MS = 3_600_000L
    private const val MIN_DURATION_SEC = 30.0

    /** Démarre le mode ; « 1 heure » fixe l'échéance. */
    fun start(draft: CinemaState, now: Long): CinemaState =
        draft.copy(active = true, untilMs = if (draft.duration == CinemaDuration.Hour) now + HOUR_MS else null)

    fun stop(c: CinemaState): CinemaState = c.copy(active = false, untilMs = null)

    /** L'échéance d'une heure est passée. */
    fun expired(c: CinemaState, now: Long): Boolean = c.active && c.untilMs != null && now >= c.untilMs

    /** L'élément est masqué en ce moment. */
    fun hides(c: CinemaState, e: CinemaElement): Boolean = c.active && e in c.hidden

    /** Nouvelle durée ; pendant le mode, l'échéance repart de maintenant. */
    fun withDuration(c: CinemaState, d: CinemaDuration, now: Long): CinemaState =
        c.copy(duration = d).let { if (it.active) start(it, now) else it }

    fun toggle(c: CinemaState, e: CinemaElement): CinemaState = c.copy(hidden = if (e in c.hidden) c.hidden - e else c.hidden + e)

    /** « Jusqu'à la fin de ce film » : levé à moins d'une seconde de la fin (`filmEnded`). */
    fun filmEnded(c: CinemaState, timeSec: Double, durationSec: Double): Boolean =
        c.active && c.duration == CinemaDuration.Film && durationSec > MIN_DURATION_SEC && timeSec >= durationSec - 1
}

/** Barre de la carte de chaleur : hauteur 0..1 et teinte 0..3 selon la part du maximum (`heatBars`). */
data class HeatBar(val height: Float, val level: Int)

/** Carte de chaleur des réactions d'un titre, au-dessus de la barre de lecture. */
object HeatRules {
    const val BUCKETS = 60
    private val LEVELS = listOf(0.25f, 0.5f, 0.8f)

    /** Barres de la carte ; rien si toutes les tranches sont nulles. */
    fun bars(buckets: List<Int>): List<HeatBar> {
        val clean = buckets.map { it.coerceAtLeast(0) }
        val max = clean.maxOrNull() ?: 0
        if (max == 0) return emptyList()
        return clean.map { v ->
            val share = v.toFloat() / max
            HeatBar(share, LEVELS.count { share >= it })
        }
    }

    /** Tranche de la position courante, −1 sans durée (`bucketAt`). */
    fun bucketAt(timeSec: Double, durationSec: Double, count: Int): Int {
        if (!(durationSec > 0) || count <= 0 || !timeSec.isFinite()) return -1
        return floor(timeSec / durationSec * count).toInt().coerceIn(0, count - 1)
    }

    /**
     * Réactions par tranche de la durée (services/core `heatmapBuckets`). Comptées ici plutôt que lues du serveur : il ne
     * connaît la durée qu'une fois le titre commencé, et la carte ne tomberait pas sur les marqueurs.
     */
    fun buckets(positions: List<Double>, durationSec: Double, count: Int = BUCKETS): List<Int> {
        val out = IntArray(count.coerceAtLeast(0))
        positions.forEach { p -> bucketAt(p, durationSec, count).takeIf { it >= 0 }?.let { out[it]++ } }
        return out.toList()
    }
}
