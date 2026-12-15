package app.laststream.ui.screens.social

import app.laststream.ui.screens.detail.utcOffsetMinutes
import kotlin.time.Clock
import kotlin.time.ExperimentalTime

/** Fuseau IANA de l'appareil (« Europe/Paris »), envoyé avec une soirée planifiée. */
internal expect fun localZoneId(): String

/** Heure courante (ms depuis 1970) : seule source d'horloge des écrans sociaux. */
@OptIn(ExperimentalTime::class)
internal fun nowMs(): Long = Clock.System.now().toEpochMilliseconds()

/** Décalage du fuseau de l'appareil (minutes) à l'instant donné. */
internal fun offsetAt(ts: Long): Int = utcOffsetMinutes(ts)
