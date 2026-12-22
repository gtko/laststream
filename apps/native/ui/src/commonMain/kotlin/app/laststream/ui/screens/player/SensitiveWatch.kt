package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.api.systemNowMillis
import app.laststream.core.model.SceneGate
import app.laststream.core.model.SensitiveCategory
import app.laststream.core.model.SensitiveDecision
import app.laststream.core.model.SensitiveScoring
import app.laststream.core.repo.SensitiveScenes
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlin.math.abs

/**
 * Scènes sensibles pendant la lecture (web : player/sessionSensitive.ts, sensitive/engine.ts) : l'image affichée est relue
 * et analysée plusieurs fois par seconde, [decision] dit s'il faut la masquer. L'interface dessine le masque.
 */
@Stable
internal class SensitiveWatch(
    private val engine: PlayerEngine,
    private val scenes: SensitiveScenes,
    private val now: () -> Long = ::systemNowMillis,
) {
    var decision by mutableStateOf(SensitiveDecision.Clear); private set
    /** Dernière image signalée, réduite à quelques couleurs : seul contenu du masque flou. */
    var blurred by mutableStateOf<List<Int>>(emptyList()); private set
    /** « Afficher » : scène en cours laissée visible, la suivante sera de nouveau masquée. */
    private var revealed by mutableStateOf(false)
    val hidden: Boolean get() = decision.hidden && !revealed

    fun reveal() { revealed = true }

    /** Analyse la lecture jusqu'à l'annulation ; [onFail] est appelé une fois si l'image ne peut pas être analysée. */
    suspend fun run(wanted: Set<SensitiveCategory>, onFail: () -> Unit) {
        if (wanted.isEmpty() || !scenes.supported) return
        try {
            scenes.prepare()
            loop(wanted, onFail)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            onFail()
        } finally {
            apply(SensitiveDecision.Clear)
            scenes.close()
        }
    }

    private suspend fun loop(wanted: Set<SensitiveCategory>, onFail: () -> Unit) {
        val gate = SceneGate()
        var seen: PlayerState? = null
        var misses = 0
        while (true) {
            delay(PERIOD_MS)
            val s = engine.state.value
            if (!s.started || still(seen, s)) continue
            if (jumped(seen, s)) { gate.reset(); revealed = false }
            seen = s
            val frame = engine.sampleFrame(SensitiveScoring.SIZE)
            if (frame == null) {
                if (++misses == MAX_MISSES) onFail()
                apply(gate.state(now()))
                continue
            }
            misses = 0
            val hits = scenes.flagged(frame, wanted)
            if (hits.isNotEmpty()) blurred = SensitiveBlur.reduce(frame, SensitiveScoring.SIZE)
            apply(gate.push(hits, now()))
        }
    }

    /** En pause sur la même image : rien à relire, le masque reste comme il est. */
    private fun still(before: PlayerState?, s: PlayerState) = before != null && s.paused && before.paused && before.positionSec == s.positionSec

    private fun jumped(before: PlayerState?, s: PlayerState) = before != null && abs(s.positionSec - before.positionSec) > JUMP_SEC + s.speed

    private fun apply(d: SensitiveDecision) {
        if (!d.hidden) revealed = false
        decision = d
    }

    companion object {
        /** Trois analyses par seconde au plus ; un appareil lent en fait moins, sans jamais les empiler. */
        const val PERIOD_MS = 333L
        const val JUMP_SEC = 3.0
        /** Une dizaine de secondes de lecture sans image lisible : on prévient. */
        const val MAX_MISSES = 30
    }
}

/** Image floue du masque : [COLS] × [ROWS] couleurs moyennes, étirées à l'écran. */
internal object SensitiveBlur {
    const val COLS = 16
    const val ROWS = 9

    /** Couleurs moyennes d'une image carrée ARVB de [side] pixels, rangée par rangée. */
    fun reduce(argb: IntArray, side: Int): List<Int> = List(COLS * ROWS) { i ->
        val xs = (i % COLS * side / COLS) until ((i % COLS + 1) * side / COLS)
        val ys = (i / COLS * side / ROWS) until ((i / COLS + 1) * side / ROWS)
        val sum = IntArray(3)
        for (y in ys) for (x in xs) for (c in 0..2) sum[c] += argb[y * side + x] shr (16 - 8 * c) and 0xFF
        val n = xs.count() * ys.count()
        (0xFF shl 24) or (sum[0] / n shl 16) or (sum[1] / n shl 8) or (sum[2] / n)
    }
}
