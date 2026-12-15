package app.laststream.core.model

/**
 * Heure locale du guide sans horloge ni fuseau du système (cœur pur) : le décalage avec UTC, en minutes, est passé en
 * paramètre par l'interface (`utcOffsetMinutes`). Calendrier grégorien proleptique (algorithme de H. Hinnant).
 */
object TvTime {
    private const val DAY = 86_400L

    /** Jour local (nombre de jours depuis le 1970-01-01) d'un instant en secondes. */
    fun localDay(sec: Long, offsetMin: Int): Long = (sec + offsetMin * 60L).floorDiv(DAY)

    /** « 20:45 » : heure locale d'un instant en secondes. */
    fun hhmm(sec: Long, offsetMin: Int): String {
        val s = (sec + offsetMin * 60L).mod(DAY)
        return pad2((s / 3600).toInt()) + ":" + pad2(((s % 3600) / 60).toInt())
    }

    /** Heure locale (0 à 23) d'un instant en secondes. */
    fun hourOf(sec: Long, offsetMin: Int): Int = ((sec + offsetMin * 60L).mod(DAY) / 3600).toInt()

    /** Date locale AAAA-MM-JJ d'un instant en secondes. */
    fun localDate(sec: Long, offsetMin: Int): String = dateOfDay(localDay(sec, offsetMin))

    /** Date AAAA-MM-JJ d'un jour (jours depuis le 1970-01-01). */
    fun dateOfDay(day: Long): String {
        val (y, m, d) = civil(day)
        return y.toString().padStart(4, '0') + "-" + pad2(m) + "-" + pad2(d)
    }

    /** Jour (depuis le 1970-01-01) d'une date AAAA-MM-JJ ; null si illisible. */
    fun dayOf(date: String): Long? {
        val parts = date.split('-').mapNotNull { it.toIntOrNull() }
        if (parts.size != 3 || parts[1] !in 1..12 || parts[2] !in 1..31) return null
        return daysFromCivil(parts[0], parts[1], parts[2])
    }

    /** Instant (secondes) de l'heure locale [hour]:[minute] du jour [date], décalé de [dayShift] jours. */
    fun localEpoch(date: String, hour: Int, minute: Int, offsetMin: Int, dayShift: Int = 0): Long? {
        val day = dayOf(date) ?: return null
        return (day + dayShift) * DAY + hour * 3600L + minute * 60L - offsetMin * 60L
    }

    private fun pad2(n: Int) = n.toString().padStart(2, '0')

    private fun civil(days: Long): Triple<Int, Int, Int> {
        val z = days + 719_468
        val era = z.floorDiv(146_097L)
        val doe = z - era * 146_097
        val yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        val mp = (5 * doy + 2) / 153
        val d = doy - (153 * mp + 2) / 5 + 1
        val m = if (mp < 10) mp + 3 else mp - 9
        val y = yoe + era * 400 + if (m <= 2) 1 else 0
        return Triple(y.toInt(), m.toInt(), d.toInt())
    }

    private fun daysFromCivil(year: Int, m: Int, d: Int): Long {
        val y = (if (m <= 2) year - 1 else year).toLong()
        val era = y.floorDiv(400L)
        val yoe = y - era * 400
        val doy = (153 * (if (m > 2) m - 3 else m + 9) + 2) / 5 + d - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }
}
