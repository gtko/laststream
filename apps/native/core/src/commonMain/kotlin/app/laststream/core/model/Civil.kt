package app.laststream.core.model

import kotlinx.serialization.Serializable

/**
 * Date civile (calendrier grégorien) sans fuseau : « Ce soir ? », calendrier, statistiques et rétrospective comptent en
 * jours locaux. L'heure locale est passée en paramètre (le décalage du fuseau vient de la plateforme, côté interface).
 */
@Serializable
data class CivilDate(val year: Int, val month: Int, val day: Int) : Comparable<CivilDate> {
    /** AAAA-MM-JJ. */
    val iso: String get() = "${year.toString().padStart(4, '0')}-${month.pad2()}-${day.pad2()}"

    /** Jours depuis le 1970-01-01. */
    val epochDay: Long get() = Civil.epochDay(year, month, day)

    /** Jour de la semaine, 0 = lundi … 6 = dimanche. */
    val weekday: Int get() = Civil.weekday(epochDay)

    fun plusDays(n: Int): CivilDate = Civil.fromEpochDay(epochDay + n)

    override fun compareTo(other: CivilDate): Int = epochDay.compareTo(other.epochDay)

    companion object {
        /** « 2026-12-15 » (le reste de la chaîne est ignoré), null si illisible. */
        fun parse(s: String?): CivilDate? {
            val m = s?.let { Regex("""^(\d{4})-(\d{2})-(\d{2})""").find(it) } ?: return null
            val (y, mo, d) = m.destructured
            val date = CivilDate(y.toInt(), mo.toInt(), d.toInt())
            return date.takeIf { it.month in 1..12 && it.day in 1..Civil.monthLength(it.year, it.month) }
        }
    }
}

private fun Int.pad2() = toString().padStart(2, '0')

/** Conversions jours ↔ dates (algorithme de H. Hinnant, exact sur tout le calendrier grégorien proleptique). */
object Civil {
    const val DAY_MS = 86_400_000L

    fun epochDay(y: Int, m: Int, d: Int): Long {
        val yy = if (m <= 2) y - 1 else y
        val era = (if (yy >= 0) yy else yy - 399) / 400
        val yoe = yy - era * 400
        val mp = (m + 9) % 12
        val doy = (153 * mp + 2) / 5 + d - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097L + doe - 719_468L
    }

    fun fromEpochDay(day: Long): CivilDate {
        val z = day + 719_468L
        val era = (if (z >= 0) z else z - 146_096) / 146_097
        val doe = z - era * 146_097
        val yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val d = (doy - (153 * mp + 2) / 5 + 1).toInt()
        val m = (if (mp < 10) mp + 3 else mp - 9).toInt()
        val y = (yoe + era * 400).toInt() + if (m <= 2) 1 else 0
        return CivilDate(y, m, d)
    }

    /** Date locale d'un instant, avec le décalage du fuseau en minutes. */
    fun dateOf(epochMs: Long, offsetMinutes: Int = 0): CivilDate =
        fromEpochDay((epochMs + offsetMinutes * 60_000L).floorDiv(DAY_MS))

    /** Minutes écoulées depuis minuit (heure locale). */
    fun minuteOfDay(epochMs: Long, offsetMinutes: Int = 0): Int =
        ((epochMs + offsetMinutes * 60_000L).mod(DAY_MS) / 60_000L).toInt()

    fun weekday(epochDay: Long): Int = (epochDay + 3).mod(7L).toInt()

    fun isLeap(y: Int): Boolean = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0

    fun monthLength(y: Int, m: Int): Int = when (m) {
        2 -> if (isLeap(y)) 29 else 28
        4, 6, 9, 11 -> 30
        else -> 31
    }
}
