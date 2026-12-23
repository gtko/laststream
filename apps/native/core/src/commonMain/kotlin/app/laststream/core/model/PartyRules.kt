package app.laststream.core.model

import kotlin.math.abs
import kotlin.math.max

// Cœur pur de la watch party : réduction des événements du salon et synchronisation par horloge serveur
// (packages/protocol/src/sync.ts et apps/web/src/party/sync.ts, mêmes seuils). Aucune horloge ici : l'instant est passé.

/** Seuils de correction de dérive (secondes), `DRIFT_IGNORE_SEC` et `DRIFT_SEEK_SEC` du protocole. */
const val DRIFT_IGNORE_SEC = 0.3
const val DRIFT_SEEK_SEC = 2.0

/** Écart toléré pendant une correction de vitesse (hystérésis : on finit de rattraper). */
const val DRIFT_SETTLE_SEC = 0.15
const val RATE_SLOW = 0.95
const val RATE_FAST = 1.05

/** Lignes de chat gardées en mémoire (`CHAT_MEMORY_LINES`) et longueur maximale d'un message (`CHAT_MAX_CHARS`). */
const val PARTY_CHAT_MEMORY = 200
const val PARTY_CHAT_MAX_CHARS = 500

/** Réactions récentes gardées pour l'animation. */
const val PARTY_REACTIONS_KEPT = 20

/** Réactions du salon (`REACTIONS`), dans l'ordre du protocole. */
val PARTY_REACTIONS = listOf("👍", "❤️", "😂", "😮", "😢", "👏", "🔥", "🎉", "😱", "🤯", "😭", "🥹", "😍", "🙌", "💀", "🍿")

/** Compte à rebours du départ (`COUNTDOWN_*_SEC`). */
const val COUNTDOWN_MIN_SEC = 1
const val COUNTDOWN_MAX_SEC = 10
const val COUNTDOWN_DEFAULT_SEC = 5

/** Délais de reconnexion du salon (`BACKOFF_MS`), le dernier se répète. */
val PARTY_BACKOFF_MS = listOf(500L, 1000L, 2000L, 4000L, 8000L, 15_000L)

/** Correction à appliquer au lecteur local. */
sealed interface DriftAction {
    data object None : DriftAction
    data class Rate(val rate: Double) : DriftAction
    data class Seek(val to: Double) : DriftAction
}

/** Position attendue (s) à l'instant serveur [serverNow] (ms) : `pos + (now - at)` tant que ça joue (`expectedPosition`). */
fun expectedPosition(playback: PartyPlayback, serverNow: Long): Double =
    if (!playback.playing) playback.pos else max(0.0, playback.pos + max(0L, serverNow - playback.at) / 1000.0)

/** Décalage d'horloge client → serveur (ms) d'un échange ping/pong (`estimateOffset`). */
fun estimateOffset(t0: Long, t1: Long, serverTime: Long): Long = serverTime - (t0 + t1) / 2

/** Meilleur échantillon d'horloge : le plus petit aller-retour, remplacé s'il a plus de 2 min (`ClockEstimator`). */
data class ClockEstimate(val offsetMs: Long = 0, val rttMs: Long = Long.MAX_VALUE, val sampledAt: Long = 0, val samples: Int = 0)

private const val CLOCK_SAMPLE_MAX_AGE_MS = 120_000L

fun ClockEstimate.add(t0: Long, t1: Long, serverTime: Long): ClockEstimate {
    val rtt = max(0L, t1 - t0)
    val stale = t1 - sampledAt > CLOCK_SAMPLE_MAX_AGE_MS || t1 < sampledAt
    return if (rtt <= rttMs || stale) ClockEstimate(estimateOffset(t0, t1, serverTime), rtt, t1, samples + 1) else copy(samples = samples + 1)
}

/**
 * Correction de dérive (`driftAction` du web) : moins de 0,3 s, rien ; jusqu'à 2 s, vitesse 0,95 (en avance) ou 1,05 (en
 * retard) ; au-delà, saut. À l'arrêt, tout écart de 0,3 s fait sauter. Sans vitesse réglable, saut dès 1 s.
 */
fun driftAction(localPos: Double, expected: Double, playing: Boolean, canRate: Boolean = true, correcting: Boolean = false): DriftAction {
    val diff = localPos - expected
    val gap = abs(diff)
    val ignore = if (correcting && canRate) DRIFT_SETTLE_SEC else DRIFT_IGNORE_SEC
    return when {
        gap < ignore -> DriftAction.None
        !playing || gap >= DRIFT_SEEK_SEC -> DriftAction.Seek(expected)
        !canRate -> if (gap >= 1.0) DriftAction.Seek(expected) else DriftAction.None
        else -> DriftAction.Rate(if (diff > 0) RATE_SLOW else RATE_FAST)
    }
}

/** Délai avant la tentative de reconnexion [attempt] (0, 1, 2…). */
fun partyBackoff(attempt: Int): Long = PARTY_BACKOFF_MS[attempt.coerceIn(0, PARTY_BACKOFF_MS.lastIndex)]

/** Compte à rebours accepté par le serveur. */
fun clampCountdown(sec: Int): Int = sec.coerceIn(COUNTDOWN_MIN_SEC, COUNTDOWN_MAX_SEC)

/** Message de chat à envoyer : sans espaces autour, 500 caractères au plus ; null s'il est vide. */
fun cleanChat(raw: String): String? = raw.trim().take(PARTY_CHAT_MAX_CHARS).takeIf { it.isNotEmpty() }

/** Applique un événement du salon à l'état (réducteur pur, testé par propriétés). */
fun reduceParty(state: PartyState, event: PartyEvent): PartyState = when (event) {
    is PartyEvent.Welcome -> state.copy(
        link = PartyLink.Open, me = event.me, room = event.room, playback = event.playback,
        participants = event.participants, chat = event.chat.takeLast(PARTY_CHAT_MEMORY), settings = event.settings,
        countdownAt = event.countdownAt, end = null, error = null,
    )
    is PartyEvent.State -> state.copy(playback = event.playback)
    is PartyEvent.Media -> state.copy(
        room = state.room?.copy(
            media = event.media,
            title = event.title ?: state.room.title,
            posterUrl = event.posterUrl ?: state.room.posterUrl,
        ),
        playback = event.playback,
    )
    is PartyEvent.Join -> state.copy(participants = state.participants.filter { it.name != event.participant.name } + event.participant)
    is PartyEvent.Leave -> state.copy(participants = state.participants.filter { it.name != event.user })
    is PartyEvent.Chat -> state.copy(chat = (state.chat.filter { it.id != event.line.id } + event.line).takeLast(PARTY_CHAT_MEMORY))
    is PartyEvent.React -> state.copy(reactions = (state.reactions + event.reaction).takeLast(PARTY_REACTIONS_KEPT))
    is PartyEvent.Settings -> state.copy(settings = event.settings)
    is PartyEvent.Prep -> state.copy(participants = state.participants.map {
        if (it.name == event.user) it.copy(ready = event.ready, quality = event.quality, status = event.status) else it
    })
    is PartyEvent.Countdown -> state.copy(countdownAt = event.at)
    is PartyEvent.Notice -> state.copy(lastNotice = event.notice)
    is PartyEvent.Muted -> state.copy(participants = state.participants.map { if (it.name == event.user) it.copy(muted = event.muted) else it })
    is PartyEvent.Host -> state.copy(participants = state.participants.map { it.copy(host = it.name == event.user) })
    is PartyEvent.Removed -> state.copy(chat = state.chat.filter { it.id != event.messageId })
    is PartyEvent.Wait -> state.copy(waitingFor = event.who)
    is PartyEvent.Error -> state.copy(error = event.code)
    is PartyEvent.Ended -> state.copy(end = event.reason, link = PartyLink.Closed)
    is PartyEvent.Link -> state.copy(link = event.link)
    is PartyEvent.Clock -> state.copy(clockOffsetMs = event.offsetMs)
}

/** Fin de séance d'un code de fermeture WebSocket (`FINAL_CLOSE_CODES`), null si l'on peut se reconnecter. */
fun partyEndOfClose(code: Int?): PartyEnd? = when (code) {
    4000 -> PartyEnd.Ended
    4001 -> PartyEnd.Expired
    4003 -> PartyEnd.Kicked
    4004 -> PartyEnd.Banned
    4009 -> PartyEnd.Replaced
    4010 -> PartyEnd.Full
    4011 -> PartyEnd.NameTaken
    4012 -> PartyEnd.NameChanged
    else -> null
}

/** Refus définitif de `POST /party/:id/join` (code d'erreur du serveur), null si l'échec est passager (`refusalReason`). */
fun partyEndOfRefusal(code: String?): PartyEnd? = when (code) {
    "room_not_found" -> PartyEnd.Ended
    "banned" -> PartyEnd.Banned
    "room_full" -> PartyEnd.Full
    "name_taken" -> PartyEnd.NameTaken
    else -> null
}
