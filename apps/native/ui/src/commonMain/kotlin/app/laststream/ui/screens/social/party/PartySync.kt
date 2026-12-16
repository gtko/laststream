package app.laststream.ui.screens.social.party

import app.laststream.core.model.DriftAction
import app.laststream.core.model.PartyPlayback
import app.laststream.core.model.driftAction
import app.laststream.core.model.expectedPosition
import app.laststream.player.PlayerState
import kotlin.math.abs

/** Saut de position local plus grand que ça (s), hors de nos propres corrections : l'utilisateur a déplacé la lecture. */
const val LOCAL_JUMP_SEC = 1.5

/** Après une commande locale envoyée, on n'applique plus l'état du salon pendant ce délai (le temps de l'écho). */
const val LOCAL_HOLD_MS = 2_000L

/** Ce que le lecteur local doit faire pour rejoindre l'état du salon. */
sealed interface SyncCommand {
    data class SetPaused(val paused: Boolean) : SyncCommand
    data class Seek(val to: Double) : SyncCommand
    data class Speed(val rate: Double) : SyncCommand
}

/** Geste local à partager avec le salon (`ctl` play / pause / seek). */
sealed interface LocalIntent {
    val pos: Double

    data class Play(override val pos: Double) : LocalIntent
    data class Pause(override val pos: Double) : LocalIntent
    data class Seek(override val pos: Double) : LocalIntent
}

/**
 * Lecture synchronisée (party/sync.ts) sur le lecteur natif, sans état Compose : compare deux relevés successifs du lecteur
 * pour reconnaître les gestes de l'utilisateur ([local]) et calcule les corrections qui rapprochent le lecteur de l'état du
 * salon ([remote], vitesse 0,95 / 1,05 ou saut, voir [driftAction]). Nos propres corrections ne sont pas prises pour des
 * gestes : la pause et le saut attendus sont notés et effacés quand le lecteur les a appliqués.
 */
class PartySync {
    private var expectPaused: Boolean? = null
    private var expectSeek: Double? = null
    private var holdUntil = 0L

    /** Geste de l'utilisateur entre [prev] et [cur] (relevés à [elapsedMs] d'écart), null si rien ou si c'est notre correction. */
    fun local(prev: PlayerState, cur: PlayerState, elapsedMs: Long, nowMs: Long): LocalIntent? {
        if (!cur.started) return null
        val intent = pauseIntent(prev, cur) ?: seekIntent(prev, cur, elapsedMs)
        if (intent != null) holdUntil = nowMs + LOCAL_HOLD_MS
        return intent
    }

    private fun pauseIntent(prev: PlayerState, cur: PlayerState): LocalIntent? {
        if (prev.paused == cur.paused) return null
        if (expectPaused == cur.paused) {
            expectPaused = null
            return null
        }
        return if (cur.paused) LocalIntent.Pause(cur.positionSec) else LocalIntent.Play(cur.positionSec)
    }

    private fun seekIntent(prev: PlayerState, cur: PlayerState, elapsedMs: Long): LocalIntent? {
        val expected = expectSeek
        if (expected != null && abs(cur.positionSec - expected) < LOCAL_JUMP_SEC) {
            expectSeek = null
            return null
        }
        val advance = if (prev.paused) 0.0 else elapsedMs / 1000.0 * prev.speed
        val jump = abs(cur.positionSec - (prev.positionSec + advance))
        return if (jump > LOCAL_JUMP_SEC && expected == null) LocalIntent.Seek(cur.positionSec) else null
    }

    /**
     * Corrections pour rejoindre [playback] à l'instant serveur [serverNow]. Rien tant que le lecteur n'a pas démarré, ni
     * juste après un geste local (son écho n'est pas encore revenu).
     */
    fun remote(playback: PartyPlayback?, serverNow: Long, cur: PlayerState, nowMs: Long, canRate: Boolean = true): List<SyncCommand> {
        if (playback == null || !cur.started || nowMs < holdUntil || cur.buffering) return emptyList()
        val out = mutableListOf<SyncCommand>()
        if (cur.paused == playback.playing) {
            expectPaused = !playback.playing
            out += SyncCommand.SetPaused(!playback.playing)
        }
        when (val a = driftAction(cur.positionSec, expectedPosition(playback, serverNow), playback.playing, canRate, correcting = cur.speed != 1.0)) {
            is DriftAction.Seek -> {
                expectSeek = a.to
                out += SyncCommand.Seek(a.to)
                if (cur.speed != 1.0) out += SyncCommand.Speed(1.0)
            }
            is DriftAction.Rate -> if (cur.speed != a.rate) out += SyncCommand.Speed(a.rate)
            DriftAction.None -> if (cur.speed != 1.0) out += SyncCommand.Speed(1.0)
        }
        return out
    }
}
