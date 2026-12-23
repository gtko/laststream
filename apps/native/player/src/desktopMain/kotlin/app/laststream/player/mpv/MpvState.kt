package app.laststream.player.mpv

import app.laststream.player.PlayerState
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Propriété observée et son format de lecture. */
internal data class Observed(val name: String, val format: Int)

/**
 * Traduction des propriétés mpv en [PlayerState]. Garde les drapeaux intermédiaires (attente du cache, recherche en
 * cours) d'où se déduit `buffering`. Logique pure : la valeur est déjà convertie depuis le format mpv
 * (Double, Boolean, Long, String ou null si la propriété n'est pas disponible).
 */
internal class StateReducer {
    private var pausedForCache = false
    private var seeking = false
    private var cacheAhead = 0.0

    fun reduce(state: PlayerState, name: String, value: Any?): PlayerState = when (name) {
        "time-pos" -> {
            val pos = (value as? Double)?.coerceAtLeast(0.0) ?: 0.0
            if (!seeking && pos != 0.0 && state.positionSec != 0.0 && abs(pos - state.positionSec) < TIME_POS_STEP_SEC) state
            else state.copy(positionSec = pos)
        }
        "duration" -> state.copy(durationSec = (value as? Double)?.takeIf { it.isFinite() && it > 0 } ?: 0.0)
        "pause" -> state.copy(paused = value as? Boolean ?: state.paused)
        "paused-for-cache" -> { pausedForCache = value as? Boolean ?: false; state.copy(buffering = pausedForCache || seeking) }
        "seeking" -> { seeking = value as? Boolean ?: false; state.copy(buffering = pausedForCache || seeking) }
        "demuxer-cache-duration" -> {
            val next = (value as? Double)?.coerceAtLeast(0.0) ?: 0.0
            cacheAhead = next
            if (next != 0.0 && state.bufferedAheadSec != 0.0 && abs(next - state.bufferedAheadSec) < CACHE_STEP_SEC) state
            else state.copy(bufferedAheadSec = next)
        }
        "volume" -> state.copy(volume = (value as? Double)?.roundToInt() ?: state.volume)
        "mute" -> state.copy(muted = value as? Boolean ?: state.muted)
        "speed" -> state.copy(speed = value as? Double ?: state.speed)
        "dwidth" -> state.copy(videoWidth = (value as? Long)?.toInt() ?: 0)
        "dheight" -> state.copy(videoHeight = (value as? Long)?.toInt() ?: 0)
        "track-list" -> state.copy(tracks = TrackSelection.parseTrackList(value as? String))
        "chapter-list" -> state.copy(chapters = MpvChapters.parse(value as? String))
        else -> state
    }

    /** Nouveau fichier : la position, la durée, les pistes et les drapeaux repartent de zéro ; le son est gardé. */
    fun reset(state: PlayerState): PlayerState {
        pausedForCache = false
        seeking = false
        cacheAhead = 0.0
        return PlayerState(paused = false, buffering = true, volume = state.volume, muted = state.muted, speed = state.speed)
    }

    companion object {
        /** Pas minimal d'émission de `time-pos` hors recherche : évite 60 recompositions Compose/s pendant la lecture. */
        const val TIME_POS_STEP_SEC = 0.25
        /** Pas minimal d'émission de `demuxer-cache-duration`. */
        const val CACHE_STEP_SEC = 0.5

        val observed = listOf(
            Observed("time-pos", Mpv.FORMAT_DOUBLE),
            Observed("duration", Mpv.FORMAT_DOUBLE),
            Observed("pause", Mpv.FORMAT_FLAG),
            Observed("paused-for-cache", Mpv.FORMAT_FLAG),
            Observed("seeking", Mpv.FORMAT_FLAG),
            Observed("demuxer-cache-duration", Mpv.FORMAT_DOUBLE),
            Observed("volume", Mpv.FORMAT_DOUBLE),
            Observed("mute", Mpv.FORMAT_FLAG),
            Observed("speed", Mpv.FORMAT_DOUBLE),
            Observed("dwidth", Mpv.FORMAT_INT64),
            Observed("dheight", Mpv.FORMAT_INT64),
            // Chaîne : mpv sérialise les propriétés de type nœud en JSON, lu par TrackSelection.parseTrackList.
            Observed("track-list", Mpv.FORMAT_STRING),
            Observed("chapter-list", Mpv.FORMAT_STRING),
        )
    }
}

internal data class Size(val width: Int, val height: Int) {
    val isEmpty get() = width <= 0 || height <= 0
}

internal data class FitRect(val left: Float, val top: Float, val width: Float, val height: Float)

internal object VideoGeometry {
    /**
     * Taille du tampon où mpv dessine : l'image (aux proportions d'affichage) ajustée dans la vue, sans jamais dépasser
     * la taille de la vidéo. Agrandir coûterait du CPU pour rien : Skia agrandit sur le GPU au moment de dessiner.
     * Réduire (petite fenêtre, vignette) économise au contraire la conversion et la recopie.
     * Largeur arrondie au multiple de 2 (et hauteur aussi) : les convertisseurs YUV 4:2:0 n'aiment pas l'impair.
     */
    fun renderSize(video: Size, view: Size): Size {
        if (video.isEmpty || view.isEmpty) return Size(0, 0)
        val scale = min(1.0, min(view.width.toDouble() / video.width, view.height.toDouble() / video.height))
        fun even(v: Double) = max(2, (v.roundToInt() / 2) * 2)
        return Size(even(video.width * scale), even(video.height * scale))
    }

    /** Rectangle où dessiner une image `image` centrée dans `box` en gardant ses proportions (bandes noires autour). */
    fun fit(image: Size, boxWidth: Float, boxHeight: Float): FitRect {
        if (image.isEmpty || boxWidth <= 0f || boxHeight <= 0f) return FitRect(0f, 0f, 0f, 0f)
        val scale = min(boxWidth / image.width, boxHeight / image.height)
        val w = image.width * scale
        val h = image.height * scale
        return FitRect((boxWidth - w) / 2f, (boxHeight - h) / 2f, w, h)
    }

    /** Pas d'alignement mpv : lignes du tampon multiples de 64 octets (chemins SIMD rapides de mpv/zimg). */
    fun stride(width: Int): Int = ((width * 4 + 63) / 64) * 64
}
