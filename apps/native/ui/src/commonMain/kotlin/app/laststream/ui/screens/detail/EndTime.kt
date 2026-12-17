package app.laststream.ui.screens.detail

import app.laststream.core.i18n.Strings
import kotlin.math.roundToLong

/** Décalage du fuseau de l'appareil (minutes) à un instant donné. */
internal expect fun utcOffsetMinutes(epochMs: Long): Int

/** Libellé court selon la langue de l'interface : français par défaut, anglais si l'interface est en anglais. */
internal fun tx(fr: String, en: String): String = if (Strings.current.code == "en") en else fr

/**
 * Heure de fin d'un film ou d'un épisode (port de apps/web/src/data/endTime.ts et ui/ficheEnds.ts). Fonctions pures :
 * l'heure courante et le décalage du fuseau sont passés en argument.
 */
object EndTime {
    private const val MIN = 60_000L

    /** Instant (ms) où se termine ce qui reste à lire, à la vitesse donnée. */
    fun endsAt(now: Long, remainingSec: Double, rate: Double = 1.0): Long {
        val r = if (rate > 0 && rate.isFinite()) rate else 1.0
        return now + (maxOf(0.0, remainingSec) / r * 1000).roundToLong()
    }

    /**
     * Heure locale d'un instant, arrondie à la minute la plus proche : « 23 h 52 » en français, « 11:52 PM » en anglais.
     * [offsetMin] : décalage du fuseau en minutes.
     */
    fun clockAt(ts: Long, offsetMin: Int, french: Boolean = Strings.current.code != "en"): String {
        val rounded = ((ts.toDouble() / MIN).roundToLong()) * MIN
        val local = rounded + offsetMin * MIN
        val minutesOfDay = (local / MIN).mod(24 * 60L).toInt()
        val h = minutesOfDay / 60
        val m = minutesOfDay % 60
        val mm = m.toString().padStart(2, '0')
        if (french) return "$h h $mm"
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "$h12:$mm " + if (h < 12) "AM" else "PM"
    }

    /**
     * « Fini vers 20 h 28 si tu lances maintenant » (film) ; « … si tu reprends maintenant » quand il est entamé
     * ([resumeLeftSec] = secondes restantes). Vide sans durée.
     */
    fun movieEndsText(runtimeMin: Int?, resumeLeftSec: Double?, now: Long, offsetMin: Int, french: Boolean = Strings.current.code != "en"): String {
        if (runtimeMin == null || runtimeMin <= 0) return ""
        val left = resumeLeftSec?.let { maxOf(60.0, it) }
        val at = clockAt(endsAt(now, left ?: (runtimeMin * 60.0)), offsetMin, french)
        return when {
            left != null && french -> "Fini vers $at si tu reprends maintenant"
            left != null -> "Done around $at if you resume now"
            french -> "Fini vers $at si tu lances maintenant"
            else -> "Done around $at if you start now"
        }
    }

    /**
     * « Encore 3 épisodes avant minuit · Saison finie vers 2 h 10 si tu enchaînes » : [episodesSec] = durées des épisodes
     * restants de la saison (le premier éventuellement entamé de [firstWatchedSec]). « Avant minuit » seulement à partir de
     * 18 h. Vide s'il ne reste rien.
     */
    fun seasonEndsText(episodesSec: List<Double>, firstWatchedSec: Double, now: Long, offsetMin: Int, french: Boolean = Strings.current.code != "en"): String {
        val list = episodesSec.filter { it > 0 }
        if (list.isEmpty()) return ""
        val lens = list.mapIndexed { i, s -> if (i == 0) maxOf(60.0, s - maxOf(0.0, firstWatchedSec)) else s }
        val total = lens.sum()
        val seasonEnd = endsAt(now, total)
        val day = 24 * 60 * MIN
        val msIntoDay = (now + offsetMin * MIN).mod(day)
        val parts = mutableListOf<String>()
        if (msIntoDay >= 18 * 60 * MIN) {
            val midnight = now + (day - msIntoDay)
            var at = now
            var before = 0
            for (s in lens) {
                at += (s * 1000).roundToLong()
                if (at <= midnight) before++ else break
            }
            if (before < lens.size) {
                parts += when {
                    before == 0 -> if (french) "Le prochain épisode finirait après minuit" else "The next episode would end after midnight"
                    before == 1 -> if (french) "Encore 1 épisode avant minuit" else "1 more episode before midnight"
                    else -> if (french) "Encore $before épisodes avant minuit" else "$before more episodes before midnight"
                }
            }
        }
        val clock = clockAt(seasonEnd, offsetMin, french)
        parts += when {
            lens.size == 1 -> if (french) "Dernier épisode de la saison, fini vers $clock" else "Last episode of the season, done around $clock"
            total <= 12 * 3600 -> if (french) "Saison finie vers $clock si tu enchaînes" else "Season done around $clock if you binge it"
            else -> if (french) "Encore ${formatMinutes((total / 60).toInt(), french)} pour finir la saison" else "${formatMinutes((total / 60).toInt(), french)} left to finish the season"
        }
        return parts.joinToString(" · ")
    }

    /** Durée en minutes comme `fmtMin` du web : « 48 min », « 1 h 58 », « 2 h ». */
    fun formatMinutes(n: Int, french: Boolean = Strings.current.code != "en"): String {
        if (n <= 0) return ""
        if (n < 60) return "$n min"
        val h = n / 60
        val r = n % 60
        return if (r != 0) "$h h ${r.toString().padStart(2, '0')}" else "$h h"
    }

    /** Heure de fin courte d'un épisode (« Fini vers 21 h 15 » / « Ends around 9:15 PM »). Vide sans durée. */
    fun episodeEndsText(
        runtimeMin: Int?,
        positionSec: Double?,
        now: Long,
        offsetMin: Int,
        french: Boolean = Strings.current.code != "en",
    ): String {
        if (runtimeMin == null || runtimeMin <= 0) return ""
        val watched = positionSec?.takeIf { it.isFinite() && it > 0.0 } ?: 0.0
        val remaining = maxOf(60.0, runtimeMin * 60.0 - watched)
        val at = clockAt(endsAt(now, remaining), offsetMin, french)
        return if (french) "Fini vers $at" else "Ends around $at"
    }

    /** Position de lecture « 1:02:03 » ou « 4:05 ». */
    fun clock(sec: Double): String {
        val s = if (sec.isFinite() && sec > 0) sec.toLong() else 0L
        val h = s / 3600
        val m = (s % 3600) / 60
        val ss = (s % 60).toString().padStart(2, '0')
        return if (h > 0) "$h:${m.toString().padStart(2, '0')}:$ss" else "$m:$ss"
    }
}
