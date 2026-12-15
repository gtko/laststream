package app.laststream.core.api

import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlin.time.Instant

/** Horloge murale en millisecondes (injectée partout ailleurs pour les tests). */
@OptIn(ExperimentalTime::class)
fun systemNowMillis(): Long = Clock.System.now().toEpochMilliseconds()

/** Date ISO 8601 du serveur (`2026-12-15T10:00:00.000Z`) en millisecondes, null si illisible. */
@OptIn(ExperimentalTime::class)
fun parseIsoMillis(value: String): Long? = runCatching { Instant.parse(value).toEpochMilliseconds() }.getOrNull()

/** Date du jour AAAA-MM-JJ (UTC) pour un instant en millisecondes. */
@OptIn(ExperimentalTime::class)
fun isoDay(millis: Long): String = Instant.fromEpochMilliseconds(millis).toString().take(10)
